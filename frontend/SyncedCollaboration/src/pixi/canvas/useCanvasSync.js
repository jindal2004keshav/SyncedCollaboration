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

function clearRemotePresenceForObjectId(remoteSelectionsRef, deletedId) {
  if (!deletedId) return;
  const map = remoteSelectionsRef?.current;
  if (!map) return;
  for (const [userId, entry] of map.entries()) {
    if (entry?.objectId === deletedId) {
      entry.box?.destroy();
      entry.label?.destroy();
      map.delete(userId);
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
  selectSprite,
  clearSelection,
  sendSelectionPresence,
  applyCrop,
  wirePointerDownForObjectRef,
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
          onObjectDeleted: (id) => clearRemotePresenceForObjectId(remoteSelectionsRef, id),
        });

        // Preserve selection
        if (prevSelectedId) {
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

