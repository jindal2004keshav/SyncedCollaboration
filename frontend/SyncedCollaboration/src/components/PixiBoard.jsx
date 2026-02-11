import "./PixiBoard.css";
import { usePixiBoard } from "../pixi/usePixiBoard";

export default function PixiBoard({handleCanvasChange, canvas}) {
  const {
    containerRef,
    selectedId,
    selectedIsGraphic,
    uploadImage,
    deleteSelected,
    addGraphic,
    recolorSelectedGraphic,
  } = usePixiBoard({ handleCanvasChange, canvas });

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
