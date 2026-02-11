import { useEffect, useRef, useState } from "react";
import { Application, Graphics } from "pixi.js";

/**
 * Owns the Pixi Application lifecycle and creates shared overlay layers.
 * Returns refs for app + overlay display objects.
 */
export function usePixiApp() {
  const containerRef = useRef(null);
  const appRef = useRef(null);
  const [app, setApp] = useState(null);

  // Overlays
  const selectionBoxRef = useRef(null);
  const transformerRef = useRef(null);
  const handlesRef = useRef({});
  const crophandlesRef = useRef({});

  useEffect(() => {
    let destroyed = false;
    let cleanupFn = null;

    const init = async () => {
      const app = new Application();
      await app.init({
        background: "#111827",
        resizeTo: containerRef.current,
        antialias: true,
      });

      if (destroyed) {
        app.destroy(true, { children: true });
        return;
      }

      appRef.current = app;
      containerRef.current.appendChild(app.canvas);

      // Stage basics
      app.stage.eventMode = "static";
      app.stage.hitArea = app.screen;
      app.stage.sortableChildren = true;

      // Selection box
      const selectionBox = new Graphics();
      selectionBox.visible = false;
      selectionBoxRef.current = selectionBox;
      app.stage.addChild(selectionBox);

      // Transformer outline
      const transformer = new Graphics();
      transformer.visible = false;
      transformerRef.current = transformer;
      app.stage.addChild(transformer);

      // Resize/rotate handles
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

      // Crop handles
      const cropHandles = {};
      const createCropHandle = (cursor) => {
        const g = new Graphics();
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

      setApp(app);
      cleanupFn = () => {};
    };

    init();

    return () => {
      destroyed = true;
      if (cleanupFn) cleanupFn();
      if (appRef.current) {
        appRef.current.destroy(true, { children: true });
        appRef.current = null;
      }
      setApp(null);
    };
  }, []);

  return {
    app,
    containerRef,
    appRef,
    selectionBoxRef,
    transformerRef,
    handlesRef,
    crophandlesRef,
  };
}

