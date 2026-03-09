import { useEffect, useMemo, useRef } from "react";
import { Sprite, Graphics } from "pixi.js";
import { getCanvasState as serializeCanvasState } from "./serializeCanvas";
import { applyCanvasDiff } from "./applyCanvasDiff";

function findObjectByIdOnStage(app, id) {
  if (!app || !id) return null;
  for (const child of app.stage.children) {
    if ((child instanceof Sprite || child instanceof Graphics) && child._id === id) return child;
  }
  return null;
}

function getLocalRectApprox(obj) {
  if (!obj) return null;
  if (obj.__cropBounds) return obj.__cropBounds;
  const sx = obj.scale?.x || 1;
  const sy = obj.scale?.y || 1;
  const baseW = obj.__baseWidth ?? obj.texture?.width ?? (sx ? obj.width / sx : obj.width) ?? 0;
  const baseH = obj.__baseHeight ?? obj.texture?.height ?? (sy ? obj.height / sy : obj.height) ?? 0;
  return { left: -baseW / 2, right: baseW / 2, top: -baseH / 2, bottom: baseH / 2 };
}

function clearRemotePresenceForObjectId(app, remoteSelectionsRef, deletedId) {
  if (!deletedId) return;
  const map = remoteSelectionsRef?.current;
  if (!map) return;
  for (const [userId, entry] of map.entries()) {
    if (entry?.objectId === deletedId) {
      entry.box?.destroy();
      entry.label?.destroy();
      map.delete(userId);
      continue;
    }

    // Group presence: remove deleted id from objectIds and redraw.
    if (Array.isArray(entry?.objectIds) && entry.objectIds.includes(deletedId)) {
      const nextIds = entry.objectIds.filter((id) => id !== deletedId);
      if (nextIds.length === 0) {
        entry.box?.destroy();
        entry.label?.destroy();
        map.delete(userId);
        continue;
      }

      entry.objectIds = nextIds;
      entry.objectId = null;

      // Recompute a conservative AABB from remaining objects and redraw box/label.
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;
      for (const id of nextIds) {
        const obj = findObjectByIdOnStage(app, id);
        if (!obj) continue;
        const r = getLocalRectApprox(obj);
        if (!r) continue;
        const corners = [
          obj.toGlobal({ x: r.left, y: r.top }),
          obj.toGlobal({ x: r.right, y: r.top }),
          obj.toGlobal({ x: r.right, y: r.bottom }),
          obj.toGlobal({ x: r.left, y: r.bottom }),
        ];
        for (const p of corners) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      }
      if (!Number.isFinite(minX)) continue;

      entry.cornersWorld = [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
      ];

      const corners = entry.cornersWorld;
      const box = entry.box;
      const label = entry.label;
      if (box) {
        box.clear();
        box.position.set(0, 0);
        box.rotation = 0;
        box.moveTo(corners[0].x, corners[0].y);
        box.lineTo(corners[1].x, corners[1].y);
        box.lineTo(corners[2].x, corners[2].y);
        box.lineTo(corners[3].x, corners[3].y);
        box.closePath();
        // Keep existing style; if none, default green-ish
        box.stroke({ width: 3, color: label?.style?.fill ?? 0x34d399, alpha: 1 });
        box.visible = true;
      }
      if (label) {
        const topLeft = corners.reduce((best, p) => {
          if (!best) return p;
          if (p.y < best.y - 0.0001) return p;
          if (Math.abs(p.y - best.y) <= 0.0001 && p.x < best.x) return p;
          return best;
        }, null);
        label.position.set(topLeft.x, topLeft.y - 6);
        label.visible = true;
      }
    }
  }
}

/**
 * Authoritative canvas sync:
 * - Serialize stage -> canvas state (`emitCanvasChange`)
 * - Apply incoming canvas state from server using an ID-based diff
 * - Preserves selection and cleans presence for deleted objects
 */
export function useCanvasSync({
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
}) {
  const isApplyingRemoteCanvasRef = useRef(false);

  const getCanvasState = useMemo(() => {
    return () =>
      serializeCanvasState({
        app: appRef.current,
        selectionBoxRef,
        transformerRef,
        handlesRef,
        crophandlesRef,
        remoteSelectionsRef,
      });
  }, [appRef, selectionBoxRef, transformerRef, handlesRef, crophandlesRef, remoteSelectionsRef]);

  const emitCanvasChange = () => {
    if (isApplyingRemoteCanvasRef.current) return;
    const state = getCanvasState();
    handleCanvasChangeRef.current(state);
  };

  // Apply authoritative canvas updates
  useEffect(() => {
    if (!app) return;

    const run = async () => {
      try {
        isApplyingRemoteCanvasRef.current = true;

        const prevSelectedId = selectedSpriteRef.current?._id || null;
        const prevSelectedCount = selectedIdsRef?.current?.size || (prevSelectedId ? 1 : 0);

        const result = await applyCanvasDiff({
          app,
          nextCanvas: canvas,
          getCurrentCanvasState: getCanvasState,
          applyCrop,
          selectionBoxRef,
          transformerRef,
          handlesRef,
          crophandlesRef,
          remoteSelectionsRef,
          wirePointerDownForObject: (obj) => wirePointerDownForObjectRef?.current?.(obj),
          onObjectDeleted: (id) => {
            clearRemotePresenceForObjectId(app, remoteSelectionsRef, id);
            pruneSelectionForDeletedId?.(id, { broadcastPresence: true });
          },
        });

        // If Pixi objects were recreated by diff, rebind selection refs to new instances.
        if (result?.recreatedById && replaceSelectedObject) {
          for (const [id, newObj] of result.recreatedById.entries()) {
            replaceSelectedObject(id, newObj);
          }
        }

        // Preserve SINGLE selection only (do not collapse multi-select to single)
        if (prevSelectedCount <= 1 && prevSelectedId) {
          const obj = findObjectByIdOnStage(app, prevSelectedId);
          if (obj) {
            selectSprite(obj);
            sendSelectionPresence("idle", { throttle: false });
          } else {
            clearSelection({ broadcastPresence: false });
          }
        }

        return result;
      } finally {
        isApplyingRemoteCanvasRef.current = false;
      }
    };

    run();
  }, [app, canvas]);

  return { getCanvasState, emitCanvasChange, isApplyingRemoteCanvasRef };
}

