import { useState } from "react";
import "./Accordion.css";

const Accordion = ({ versionData, versionHistoryPagination, handleText1Change, handleText2Change, handleText3Change, handleImageChange, applyCompleteChangesFromHistory }) => {
  const [isActive, setIsActive] = useState(false);

  if (!versionData) return null;

  const formatDate = (dateString) => {
    if (!dateString) return "Unknown date";
    const date = new Date(dateString);
    return date.toLocaleString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };
  // console.log("versionData: ", versionData);
  const hasImage = versionData.data?.image && versionData.data.image !== null && versionData.data.image !== "";

  return (
    <div className="accordion-container">
      {/* Accordion Header */}
      <div
        onClick={() => setIsActive(!isActive)}
        className={`accordion-header ${isActive ? "active" : ""}`}
      >
        <div className="accordion-header-content">
          <span className="accordion-version-text">
            Version {versionData.version}
          </span>
          <span className="accordion-date-text">
            {formatDate(versionData.createdAt)}
          </span>
        </div>
        <span className={`accordion-arrow ${isActive ? "active" : ""}`}>
          ▼
        </span>
      </div>

      {/* Accordion Content */}
      {isActive && (
        <div className="accordion-content">
          <div className="accordion-field-container">
            <strong className="accordion-label">Text 1:</strong>
            <p className="accordion-text-field">
              {versionData.data?.text1}
            </p>
            <button onClick={() => handleText1Change(versionData.data?.text1)}>Apply Changes</button>
          </div>

          <div className="accordion-field-container">
            <strong className="accordion-label">Text 2:</strong>
            <p className="accordion-text-field">
              {versionData.data?.text2}
            </p>
            <button onClick={() => handleText2Change(versionData.data?.text2)}>Apply Changes</button>
          </div>

          <div className="accordion-field-container">
            <strong className="accordion-label">Text 3:</strong>
            <textarea
              readOnly
              value={versionData.data?.text3}
              className="accordion-textarea"
            />
            <button onClick={() => handleText3Change(versionData.data?.text3)}>Apply Changes</button>
          </div>

          {hasImage ?  (
            <div className="accordion-field-container">
              <strong className="accordion-label">Image:</strong>
              <div className="accordion-image-container">
                <img
                  src={versionData.data.image}
                  alt={`Version ${versionData.version}`}
                  className="accordion-image"
                />
              </div>
            </div>
          ) : (
            <div className="accordion-field-container">
              <strong className="accordion-label">Image:</strong>
              <p className="accordion-text-field">(empty)</p>
            </div>
          )}
          <button onClick={() => handleImageChange(versionData.data?.image)}>Apply Changes</button>

          {versionData.updatedAt && (
            <div className="accordion-updated">
              Last updated: {formatDate(versionData.updatedAt)}
            </div>
          )}
          <div><button onClick={() => applyCompleteChangesFromHistory(versionData.data)}>Apply complete Changes</button></div>
        </div>
      )}
    </div>
  );
};

export default Accordion;

