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
    if (!s || !send || !currentUserId) return false;

    const now = performance.now();
    if (throttle && now - lastPresenceEmitRef.current < presenceThrottleMs) return false;
    lastPresenceEmitRef.current = now;

    const payload = buildSelectionPayload(mode);
    if (!payload.hasSelection) {
      send({ userId: currentUserId, hasSelection: false });
      return true;
    }
    send(payload);
    return true;
  };

  /**
   * Group presence emitter:
   * Sends a set of ids + a single delta transform (incremental).
   */
  const sendGroupSelectionPresence = (mode = "idle", payload, { throttle = true } = {}) => {
    const currentUserId = currentUserIdRef.current;
    const s = socketRef.current;
    const send = sendSelectionChangeRef.current;
    if (!s || !send || !currentUserId) return false;

    const objectIds = payload?.selection?.objectIds;
    const delta = payload?.delta ?? null;
    const overlay = payload?.overlay ?? null;
    const hasOverlayCorners = Array.isArray(overlay?.cornersWorld) && overlay.cornersWorld.length === 4;
    if (!Array.isArray(objectIds) || objectIds.length === 0) return false;
    // Allow "idle selection" broadcasts with overlay baseline even when delta is missing.
    if (!delta?.kind && !hasOverlayCorners) return false;

    const now = performance.now();
    if (throttle && now - lastPresenceEmitRef.current < presenceThrottleMs) return false;
    lastPresenceEmitRef.current = now;

    send({
      userId: currentUserId,
      hasSelection: true,
      selection: { kind: "multi", objectIds },
      delta,
      overlay: hasOverlayCorners ? { cornersWorld: overlay.cornersWorld } : undefined,
      mode,
    });
    return true;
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

      // -------- GROUP (multi-select) presence --------
      if (data.selection?.kind === "multi" && Array.isArray(data.selection.objectIds)) {
        const objectIds = data.selection.objectIds.filter(Boolean);
        const delta = data.delta || null;
        const overlayCornersWorld =
          Array.isArray(data.overlay?.cornersWorld) && data.overlay.cornersWorld.length === 4
            ? data.overlay.cornersWorld
            : null;
        const color = getRemoteUserColor(data.userId);

        // Create/update overlay entry (one overlay per remote user)
        let entry = map.get(data.userId);
        if (!entry) {
          const box = new Graphics();
          box.eventMode = "none";

          const label = new Text({
            text: data.userId.slice(0, 6),
            style: { fill: color, fontSize: 12 },
          });
          label.eventMode = "none";
          if (label.anchor?.set) label.anchor.set(0, 1);

          app.stage.addChild(box);
          app.stage.addChild(label);
          entry = {
            box,
            label,
            objectId: null,
            objectIds: [],
            mode: null,
            kind: "multi",
            // group box corners in world/stage coords (4 points, oriented)
            cornersWorld: null,
          };
          map.set(data.userId, entry);
        }

        const prevIdsStr = Array.isArray(entry.objectIds) ? entry.objectIds.join(",") : "";
        entry.objectId = null;
        entry.objectIds = objectIds;
        entry.mode = data.mode || null;
        entry.kind = "multi";

        const findById = (id) => {
          for (const child of app.stage.children) {
            if ((child instanceof Sprite || child instanceof Graphics) && child._id === id) return child;
          }
          return null;
        };

        const getLocalRect = (obj) => {
          if (obj.__cropBounds) return obj.__cropBounds;
          const sx = obj.scale?.x || 1;
          const sy = obj.scale?.y || 1;
          const baseW =
            obj.__baseWidth ?? obj.texture?.width ?? (sx ? obj.width / sx : obj.width) ?? 0;
          const baseH =
            obj.__baseHeight ?? obj.texture?.height ?? (sy ? obj.height / sy : obj.height) ?? 0;
          return { left: -baseW / 2, right: baseW / 2, top: -baseH / 2, bottom: baseH / 2 };
        };

        const applyDeltaToPoint = (p, d) => {
          if (!p || !d?.kind) return p;
          if (d.kind === "translate") {
            return { x: p.x + (d.dx || 0), y: p.y + (d.dy || 0) };
          }
          if ((d.kind === "rotate" || d.kind === "scale") && d.pivotWorld) {
            const pivot = d.pivotWorld;
            const vx = p.x - pivot.x;
            const vy = p.y - pivot.y;

            if (d.kind === "rotate") {
              const a = d.dRot || 0;
              const cos = Math.cos(a);
              const sin = Math.sin(a);
              const rx = vx * cos - vy * sin;
              const ry = vx * sin + vy * cos;
              return { x: pivot.x + rx, y: pivot.y + ry };
            }

            const sx = typeof d.sx === "number" ? d.sx : 1;
            const sy = typeof d.sy === "number" ? d.sy : 1;
            return { x: pivot.x + vx * sx, y: pivot.y + vy * sy };
          }
          return p;
        };

        const applyDeltaToObject = (obj, d) => {
          if (!obj || !d?.kind) return;

          if (d.kind === "translate") {
            const dx = d.dx || 0;
            const dy = d.dy || 0;
            obj.x += dx;
            obj.y += dy;
          } else if (d.kind === "rotate" && d.pivotWorld) {
            const dRot = d.dRot || 0;
            if (!dRot) return;
            const pivot = d.pivotWorld;
            const cos = Math.cos(dRot);
            const sin = Math.sin(dRot);
            const vx = obj.x - pivot.x;
            const vy = obj.y - pivot.y;
            const rx = vx * cos - vy * sin;
            const ry = vx * sin + vy * cos;
            obj.x = pivot.x + rx;
            obj.y = pivot.y + ry;
            obj.rotation = (obj.rotation || 0) + dRot;
          } else if (d.kind === "scale" && d.pivotWorld) {
            const sx = typeof d.sx === "number" ? d.sx : 1;
            const sy = typeof d.sy === "number" ? d.sy : 1;
            const pivot = d.pivotWorld;
            obj.x = pivot.x + (obj.x - pivot.x) * sx;
            obj.y = pivot.y + (obj.y - pivot.y) * sy;
            obj.scale.set((obj.scale?.x ?? 1) * sx, (obj.scale?.y ?? 1) * sy);
          }

          if (obj.__cropMask) {
            obj.__cropMask.position.set(obj.x, obj.y);
            obj.__cropMask.rotation = obj.rotation;
            obj.__cropMask.scale.set(obj.scale?.x || 1, obj.scale?.y || 1);
          }
        };

        // If sender provides a baseline overlay, trust it (prevents "jump" on first frame).
        if (overlayCornersWorld) {
          entry.cornersWorld = overlayCornersWorld.map((p) => ({ x: p.x, y: p.y }));
        }

        // Initialize group oriented box from current object AABB if missing or selection changed.
        const needsInit =
          !Array.isArray(entry.cornersWorld) ||
          entry.cornersWorld.length !== 4 ||
          prevIdsStr !== objectIds.join(",");

        if (needsInit) {
          let minX = Infinity,
            minY = Infinity,
            maxX = -Infinity,
            maxY = -Infinity;

          for (const id of objectIds) {
            const obj = findById(id);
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
          if (!Number.isFinite(minX)) return;
          entry.cornersWorld = [
            { x: minX, y: minY }, // tl
            { x: maxX, y: minY }, // tr
            { x: maxX, y: maxY }, // br
            { x: minX, y: maxY }, // bl
          ];
        }

        // Apply incremental delta to:
        // 1) the objects (live preview)
        // 2) the oriented group box corners (so overlay rotates/scales too)
        if (delta) {
          for (const id of objectIds) {
            const obj = findById(id);
            if (obj) applyDeltaToObject(obj, delta);
          }
          entry.cornersWorld = (entry.cornersWorld || []).map((p) => applyDeltaToPoint(p, delta));
        }

        const corners = entry.cornersWorld;
        if (!Array.isArray(corners) || corners.length !== 4) return;

        const { box, label } = entry;
        box.zIndex = 9000;
        label.zIndex = 9001;

        // Draw oriented rectangle as a polygon (in world/stage coords)
        box.clear();
        box.position.set(0, 0);
        box.rotation = 0;
        box.moveTo(corners[0].x, corners[0].y);
        box.lineTo(corners[1].x, corners[1].y);
        box.lineTo(corners[2].x, corners[2].y);
        box.lineTo(corners[3].x, corners[3].y);
        box.closePath();
        box.stroke({ width: 3, color, alpha: 1 });
        box.visible = true;

        // Label above the rotated top-left corner (screen-space top-left among corners)
        label.text = data.userId.slice(0, 6);
        label.style.fill = color;
        const topLeft = corners.reduce((best, p) => {
          if (!best) return p;
          if (p.y < best.y - 0.0001) return p;
          if (Math.abs(p.y - best.y) <= 0.0001 && p.x < best.x) return p;
          return best;
        }, null);
        label.position.set(topLeft.x, topLeft.y - 6);
        label.visible = true;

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
    sendGroupSelectionPresence,
    clearOwnSelectionPresence,
  };
}

