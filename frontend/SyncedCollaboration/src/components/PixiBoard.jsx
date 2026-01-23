import { useEffect, useRef, useState } from "react";
import { Assets, Sprite, Application, Graphics } from "pixi.js";
import { api } from "../api/axios";

export default function PixiBoard() {
  const containerRef = useRef(null);
  const appRef = useRef(null);

  const selectedSpriteRef = useRef(null);

  const selectionBoxRef = useRef(null);

  const transformerRef = useRef(null);
  const handlesRef = useRef({});

  const [selectedId, setSelectedId] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);

  // global drag state
  const dragStateRef = useRef({
    dragging: false,
    target: null,
    offsetX: 0,
    offsetY: 0,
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

    const bounds = sprite.getBounds();

    selection.clear();
    selection.rect(bounds.x, bounds.y, bounds.width, bounds.height);
    selection.stroke({ width: 2, color: 0x22c55e, alpha: 1 });
    selection.visible = true;
  };

  const clearSelection = () => {
    selectedSpriteRef.current = null;
    setSelectedId(null);

    if (selectionBoxRef.current) selectionBoxRef.current.visible = false;

    const transformer = transformerRef.current;
    if (transformer) transformer.visible = false;

    const handles = handlesRef.current;
    Object.values(handles).forEach((h) => (h.visible = false));
  };

  const selectSprite = (sprite) => {
    selectedSpriteRef.current = sprite;
    setSelectedId(sprite._id);
    updateSelectionBox();
  };

  const deleteSelected = () => {
    const sprite = selectedSpriteRef.current;
    if (!sprite) return;

    sprite.destroy();
    clearSelection();
  };

  // Transformer (rectangle + handles)
  const updateTransformer = () => {
    const sprite = selectedSpriteRef.current;
    const transformer = transformerRef.current;
    const handles = handlesRef.current;

    if (!sprite || !transformer) {
      if (transformer) transformer.visible = false;
      Object.values(handles).forEach((h) => (h.visible = false));
      return;
    }

    const b = sprite.getBounds();

    transformer.clear();
    transformer.rect(b.x, b.y, b.width, b.height);
    transformer.stroke({ width: 2, color: 0x22c55e });

    transformer.visible = true;

    // handles positions (MVP: axis-aligned bbox)
    handles.tl.position.set(b.x, b.y);
    handles.tr.position.set(b.x + b.width, b.y);
    handles.bl.position.set(b.x, b.y + b.height);
    handles.br.position.set(b.x + b.width, b.y + b.height);

    handles.rot.position.set(b.x + b.width / 2, b.y - 30);

    Object.values(handles).forEach((h) => (h.visible = true));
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

        t.mode = "resize";
        t.handle = handleKey;
        t.start = {
          mouse: { x: e.global.x, y: e.global.y },
          scaleX: sprite.scale.x,
          scaleY: sprite.scale.y,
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

        const b = sprite.getBounds();
        const cx = b.x + b.width / 2;
        const cy = b.y + b.height / 2;

        const startAngle = Math.atan2(e.global.y - cy, e.global.x - cx);

        t.mode = "rotate";
        t.start = {
          cx,
          cy,
          startAngle,
          rotation: sprite.rotation,
        };
      };

      handles.rot.on("pointerdown", startRotate);

      // ---------- GLOBAL MOVE / UP ----------
      app.stage.on("pointermove", (e) => {
        const sprite = selectedSpriteRef.current;

        // rotate
        if (t.mode === "rotate" && sprite) {
          const angle = Math.atan2(e.global.y - t.start.cy, e.global.x - t.start.cx);
          sprite.rotation = t.start.rotation + (angle - t.start.startAngle);
          return;
        }

        // resize (MVP scale based)
        if (t.mode === "resize" && sprite) {
          const dx = e.global.x - t.start.mouse.x;
          const dy = e.global.y - t.start.mouse.y;

          const sx = t.start.scaleX + dx / 300;
          const sy = t.start.scaleY + dy / 300;

          sprite.scale.set(Math.max(0.05, sx), Math.max(0.05, sy));
          return;
        }

        // drag move
        const drag = dragStateRef.current;
        if (drag.dragging && drag.target) {
          drag.target.x = e.global.x - drag.offsetX;
          drag.target.y = e.global.y - drag.offsetY;
        }
      });

      const endTransforms = () => {
        const drag = dragStateRef.current;
        drag.dragging = false;
        drag.target = null;

        t.mode = null;
        t.handle = null;
      };

      app.stage.on("pointerup", endTransforms);
      app.stage.on("pointerupoutside", endTransforms);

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
      });

      app.stage.addChild(sprite);

      // ensure overlays remain top-most
      if (selectionBoxRef.current) app.stage.addChild(selectionBoxRef.current);
      if (transformerRef.current) app.stage.addChild(transformerRef.current);
      Object.values(handlesRef.current).forEach((h) => app.stage.addChild(h));

      selectSprite(sprite);
    };

    add();
  }, [imageUrl]);

  return (
    <>
      <div style={{ padding: 12, color: "white", background: "#0f172a" }}>
        <input type="file" accept="image/*" onChange={uploadImage} />
        <button
          onClick={deleteSelected}
          disabled={!selectedId}
          style={{ marginLeft: 12 }}
        >
          Delete Selected
        </button>
        <span style={{ marginLeft: 12, opacity: 0.85 }}>
          Selected: {selectedId ? selectedId.slice(0, 8) : "none"}
        </span>
      </div>

      <div
        ref={containerRef}
        style={{
          width: "100%",
          height: "95vh",
          overflow: "hidden",
        }}
      />
    </>
  );
}
