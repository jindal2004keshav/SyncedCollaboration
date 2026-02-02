import { useEffect, useRef, useState } from "react";
import { Assets, Sprite, Application, Graphics } from "pixi.js";
import { api } from "../api/axios";
import "./PixiBoard.css";

export default function PixiBoard() {
  const containerRef = useRef(null);
  const appRef = useRef(null);

  const selectedSpriteRef = useRef(null);

  const selectionBoxRef = useRef(null);

  const transformerRef = useRef(null);
  const handlesRef = useRef({});
  const crophandlesRef = useRef({});

  const [selectedId, setSelectedId] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);
  const [selectedIsGraphic, setSelectedIsGraphic] = useState(false);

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

    // Draw selection box in sprite's local space and then align with sprite's
    // world position / rotation so it matches exactly (including rotation).
    const w = sprite.width;
    const h = sprite.height;

    selection.position.set(sprite.x, sprite.y);
    selection.rotation = sprite.rotation;

    // Because the sprite's anchor is set to 0.5, 0.5 we draw from center
    selection.rect(-w / 2, -h / 2, w, h);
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
  };

  const selectSprite = (sprite) => {
    selectedSpriteRef.current = sprite;
    setSelectedId(sprite._id);
    setSelectedIsGraphic(sprite instanceof Graphics);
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

    transformer.clear();

    // Draw transformer aligned with the sprite's transform (position + rotation)
    // sprite.width and sprite.height already account for scale
    const w = sprite.width;
    const h = sprite.height;

    transformer.position.set(sprite.x, sprite.y);
    transformer.rotation = sprite.rotation;

    // Rectangle centered at sprite (since anchor is 0.5, 0.5)
    transformer.rect(-w / 2, -h / 2, w, h);
    transformer.stroke({ width: 2, color: 0x22c55e });

    transformer.visible = true;

    // Handle positions: compute corners in sprite's local space (center is at 0,0 due to anchor 0.5)
    // Then transform to world coordinates accounting for rotation
    const cos = Math.cos(sprite.rotation);
    const sin = Math.sin(sprite.rotation);
    const cx = sprite.x;
    const cy = sprite.y;

    // Local corner positions relative to sprite center
    const localCorners = {
      tl: { x: -w / 2, y: -h / 2 },
      tr: { x:  w / 2, y: -h / 2 },
      bl: { x: -w / 2, y:  h / 2 },
      br: { x:  w / 2, y:  h / 2 },
      rot: { x: 0, y: -h / 2 - 30 },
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

      const cropHandles = {};
      const createCropHandle = (cursor) => {
        const g = new Graphics();
        g.crop(0, 0, 7);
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

        // Calculate opposite corner that should stay fixed
        const w = sprite.width;
        const h = sprite.height;
        const cos = Math.cos(sprite.rotation);
        const sin = Math.sin(sprite.rotation);
        const cx = sprite.x;
        const cy = sprite.y;

        const transformPoint = (local) => {
          return {
            x: cx + local.x * cos - local.y * sin,
            y: cy + local.x * sin + local.y * cos,
          };
        };

        // Local corner positions
        const corners = {
          tl: { x: -w / 2, y: -h / 2 },
          tr: { x:  w / 2, y: -h / 2 },
          bl: { x: -w / 2, y:  h / 2 },
          br: { x:  w / 2, y:  h / 2 },
        };

        // Opposite corners map
        const oppositeCorners = {
          tl: "br",
          tr: "bl",
          bl: "tr",
          br: "tl",
        };

        const draggedCorner = corners[handleKey];
        const fixedCorner = corners[oppositeCorners[handleKey]];

        // World positions
        const draggedWorld = transformPoint(draggedCorner);
        const fixedWorld = transformPoint(fixedCorner);

        const base = getBaseSize(sprite);

        t.mode = "resize";
        t.handle = handleKey;
        t.start = {
          mouse: { x: e.global.x, y: e.global.y },
          spriteX: sprite.x,
          spriteY: sprite.y,
          spriteRotation: sprite.rotation,
          scaleX: sprite.scale.x,
          scaleY: sprite.scale.y,
          baseWidth: base.w,
          baseHeight: base.h,
          draggedWorldStart: draggedWorld,
          fixedWorld: fixedWorld,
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

      const startCrop = (e) => {
        e.stopPropagation();
        const sprite = selectedSpriteRef.current;
        if (!sprite) return;

        t.mode = "crop";
        t.start = {
          mouse: { x: e.global.x, y: e.global.y },
        };
      }

      handles.rot.on("pointerdown", startRotate);
      crophandlesRef.current.l.on("pointerdown", startCrop);
      crophandlesRef.current.r.on("pointerdown", startCrop);
      crophandlesRef.current.t.on("pointerdown", startCrop);
      crophandlesRef.current.b.on("pointerdown", startCrop);

      // ---------- GLOBAL MOVE / UP ----------
      app.stage.on("pointermove", (e) => {
        const sprite = selectedSpriteRef.current;

        // rotate
        if (t.mode === "rotate" && sprite) {
          const angle = Math.atan2(e.global.y - t.start.cy, e.global.x - t.start.cx);
          sprite.rotation = t.start.rotation + (angle - t.start.startAngle);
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

          // Apply scale proportionally
          const newScaleX = start.scaleX * scaleFactor;
          const newScaleY = start.scaleY * scaleFactor;

          // Ensure minimum scale
          const minScale = 0.05;
          const finalScaleX = Math.max(minScale, newScaleX);
          const finalScaleY = Math.max(minScale, newScaleY);

          // Calculate new center position to keep fixed corner in place
          // Get local corner positions (in texture space)
          const corners = {
            tl: { x: -start.baseWidth / 2, y: -start.baseHeight / 2 },
            tr: { x:  start.baseWidth / 2, y: -start.baseHeight / 2 },
            bl: { x: -start.baseWidth / 2, y:  start.baseHeight / 2 },
            br: { x:  start.baseWidth / 2, y:  start.baseHeight / 2 },
          };

          const oppositeCorners = {
            tl: "br",
            tr: "bl",
            bl: "tr",
            br: "tl",
          };

          const fixedCornerLocal = corners[oppositeCorners[t.handle]];

          // Transform fixed corner from local to world space with new scale
          const cos = Math.cos(start.spriteRotation);
          const sin = Math.sin(start.spriteRotation);

          // Fixed corner in local space with new scale
          const scaledFixedLocalX = fixedCornerLocal.x * finalScaleX;
          const scaledFixedLocalY = fixedCornerLocal.y * finalScaleY;

          // Calculate where fixed corner would be with new scale at old center
          const tempFixedWorldX = start.spriteX + scaledFixedLocalX * cos - scaledFixedLocalY * sin;
          const tempFixedWorldY = start.spriteY + scaledFixedLocalX * sin + scaledFixedLocalY * cos;

          // Calculate offset to keep fixed corner at original world position
          const offsetX = fixedWorld.x - tempFixedWorldX;
          const offsetY = fixedWorld.y - tempFixedWorldY;

          // Update sprite
          sprite.scale.set(finalScaleX, finalScaleY);
          sprite.x = start.spriteX + offsetX;
          sprite.y = start.spriteY + offsetY;

          return;
        }

        // crop
        if (t.mode === "crop" && sprite) {
          const start = t.start;
          const mouse = start.mouse;
          const x = e.global.x;
          const y = e.global.y;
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
    });

    app.stage.addChild(g);

    // ensure overlays remain top-most
    if (selectionBoxRef.current) app.stage.addChild(selectionBoxRef.current);
    if (transformerRef.current) app.stage.addChild(transformerRef.current);
    Object.values(handlesRef.current).forEach((h) => app.stage.addChild(h));

    selectSprite(g);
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
