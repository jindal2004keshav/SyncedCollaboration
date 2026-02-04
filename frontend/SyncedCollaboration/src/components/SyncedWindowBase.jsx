import { useState, useEffect, useRef, useCallback } from "react";
import { useSocket } from "../context/SocketProvider";
import { useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthProvider";
import {api} from "../api/axios";
import useDebouncedCallback from "../hooks/useDebouncedCallback";
import Accordion from "./Accordion";
import PixiBoard from "./PixiBoard";
import "./SyncedWindowBase.css";

const SyncedWindowBase = ({ title }) => {
  const location = useLocation();
  const { socket } = useSocket();
  const { auth } = useAuth();

  const [text1, setText1] = useState("");
  const [text2, setText2] = useState("");
  const [text3, setText3] = useState("");
  const [image, setImage] = useState(null);
  const [canvas, setCanvas] = useState({});
  const [baseVersion, setBaseVersion] = useState(0);
  const [versionHistory, setVersionHistory] = useState([]);
  const [versionHistoryPage, setVersionHistoryPage] = useState(1);
  const [versionHistoryLimit] = useState(10); // Can be made configurable
  const [versionHistoryPagination, setVersionHistoryPagination] = useState({
    currentPage: 1,
    totalPages: 1,
    totalVersions: 0,
    limit: 10,
    hasNextPage: false,
    hasPrevPage: false
  });

  const fileRef = useRef(null);
  
  // Store server-confirmed state (last state confirmed by server - for rollback on conflict/error)
  const serverConfirmedStateRef = useRef({ text1: "", text2: "", text3: "", image: null });
  const latestRef = useRef({ text1, text2, text3, image });
  const pendingUpdateRef = useRef(null); // Track pending update type and value


  useEffect(() => {
    latestRef.current.text1 = text1;
    latestRef.current.text2 = text2;
    latestRef.current.text3 = text3;
    latestRef.current.image = image;
  }, [text1, text2, text3, image]);

  // Fetch latest window data and update version
  const fetchLatestWindowData = useCallback(async () => {
    try {
      const windowId = location.pathname.split("/").pop();
      const res = await api.get(`/api/v1/windows/${windowId}/latest`);
      // console.log("currentWindowData: ", res.data);
      if (res.data.success) {
        const windowData = res.data.data.window;
        setText1(windowData.data.text1 || "");
        setText2(windowData.data.text2 || "");
        setText3(windowData.data.text3 || "");
        setImage(windowData.data.image || null);
        setCanvas(windowData.data.canvas || {});
        setBaseVersion(windowData.version || 0);
        serverConfirmedStateRef.current = {text1, text2, text3, image};
      } else {
        const emptyData = { text1: "", text2: "", text3: "", image: null };
        setText1("");
        setText2("");
        setText3("");
        setImage(null);
        setCanvas({});
        setBaseVersion(0);
        serverConfirmedStateRef.current = emptyData;
      }
    } catch (error) {
      console.error("Error fetching latest window data:", error);
    }
  }, [location.pathname]);

  const fetchWindowVersionHistory = useCallback(async (page = versionHistoryPage, limit = versionHistoryLimit) => {
    try {
      const windowId = location.pathname.split("/").pop();
      const res = await api.get(`/api/v1/windows/${windowId}/versionHistory`, {
        params: {
          page: page,
          limit: limit
        }
      });
      console.log("windowVersionHistory: ", res.data);
      if (res.data.success) {
        // Backend returns: { success: true, data: { versions: [...], pagination: {...} } }
        const versions = res.data.data.versions || [];
        const pagination = res.data.data.pagination || {};
        
        setVersionHistory(versions);
        // console.log("versionHistory: ", versions);
        setVersionHistoryPagination({
          currentPage: pagination.currentPage || page,
          totalPages: pagination.totalPages || 1,
          totalVersions: pagination.totalVersions || 0,
          limit: pagination.limit || limit,
          hasNextPage: pagination.hasNextPage || false,
          hasPrevPage: pagination.hasPrevPage || false
        });
        if (pagination.currentPage && pagination.currentPage !== versionHistoryPage) {
          setVersionHistoryPage(pagination.currentPage);
        }
      }
    } catch (error) {
      console.error("Error fetching window version history:", error.response?.data?.message || error.message);
    }
  }, [location.pathname, versionHistoryLimit]);

  // Handle routeChanged event from server
  useEffect(() => {
    if (!socket) return;

    socket.emit("routeChanged", {
      path: location.pathname.split("/").pop(),
    });

    fetchLatestWindowData();
    fetchWindowVersionHistory();
  }, [location.pathname, socket]);

  useEffect(() => {
    fetchWindowVersionHistory(versionHistoryPage, versionHistoryLimit);
  }, [versionHistoryPage, versionHistoryLimit, baseVersion]);

  // Handle windowUpdated broadcast from server
  useEffect(() => {
    if (!socket) return;

    // Handle windowUpdated broadcast from server
    const handleWindowUpdated = async (data) => {
      console.log("windowUpdated received: ", data);
      const windowId = location.pathname.split("/").pop();
      
      if (data.windowId === windowId) {
        const newVersion = data.window.version;
        if (newVersion > baseVersion) {
          const windowData = data.window.data;
          setText1(windowData.text1 || "");
          setText2(windowData.text2 || "");
          setText3(windowData.text3 || "");
          setImage(windowData.image || null);
          setCanvas(windowData.canvas || {});
        setBaseVersion(newVersion);
        serverConfirmedStateRef.current = {text1, text2, text3, image};
        } else if (newVersion < baseVersion) {
          console.log("Received older version, fetching latest...");
          await fetchLatestWindowData();
        }
      }
    };

    socket.on("windowUpdated", handleWindowUpdated);

    return () => {
      if (socket) {
        socket.off("windowUpdated", handleWindowUpdated);
      }
    };
  }, [socket, location.pathname, baseVersion, fetchLatestWindowData]);

  // Send update to server and handle ACK from server
  const sendUpdate = async (overrideData = {}) => {
    console.log("sendUpdate: baseVersion:", baseVersion);
    if (!socket) return;
    
    // Use override values if provided, otherwise use current state
    const updateData = {
      text1: overrideData.text1 !== undefined ? overrideData.text1 : text1,
      text2: overrideData.text2 !== undefined ? overrideData.text2 : text2,
      text3: overrideData.text3 !== undefined ? overrideData.text3 : text3,
      image: overrideData.image !== undefined ? overrideData.image : image,
      canvas: overrideData.canvas !== undefined ? overrideData.canvas : canvas,
    };
    
    // Store pending update
    pendingUpdateRef.current = updateData;
   
    // Send update with current baseVersion
    socket.emit("message", {
      text1: updateData.text1,
      text2: updateData.text2,
      text3: updateData.text3,
      image: updateData.image,
      canvas: updateData.canvas,
      componentName: location.pathname.split("/").pop(),
      _id: auth?.user?._id,
      baseVersion: baseVersion,
    }, (ack) => {
      console.log("ACK received: ", ack);
      
      if (ack && ack.success) {
        // Update version to the new version from ACK
        if (ack.version !== undefined) {
          setBaseVersion(ack.version);
        }
        // Update state with the confirmed window data from ACK
        if (ack.window && ack.window.data) {
          setText1(ack.window.data.text1 || "");
          setText2(ack.window.data.text2 || "");
          setText3(ack.window.data.text3 || "");
          setImage(ack.window.data.image || null);
          setCanvas(ack.window.data.canvas || {});
          serverConfirmedStateRef.current = {text1, text2, text3, image, canvas};
        }
        // Clear pending update
        pendingUpdateRef.current = null;
      } else if (ack && ack.conflict) {
        // Conflict: Rollback to server-confirmed state and apply latest from ACK
        console.log("Conflict detected, rolling back to server-confirmed state and applying latest");
        
        // Apply latest data from conflict ACK (this is the current server state)
        if (ack.data) {
          // Rollback to server-confirmed state (the state before our failed update)
          setText1(ack.data.text1 !== undefined ? ack.data.text1 : serverConfirmedStateRef.current.text1);
          setText2(ack.data.text2 !== undefined ? ack.data.text2 : serverConfirmedStateRef.current.text2);
          setText3(ack.data.text3 !== undefined ? ack.data.text3 : serverConfirmedStateRef.current.text3);
          setImage(ack.data.image !== undefined ? ack.data.image : serverConfirmedStateRef.current.image);
          setCanvas(ack.data.canvas !== undefined ? ack.data.canvas : serverConfirmedStateRef.current.canvas);
          // Update server-confirmed state to the conflict data
          serverConfirmedStateRef.current = {text1, text2, text3, image, canvas};
        } else {
          // If no conflict data, rollback to last server-confirmed state
          setText1(serverConfirmedStateRef.current.text1 || "");
          setText2(serverConfirmedStateRef.current.text2 || "");
          setText3(serverConfirmedStateRef.current.text3 || "");
          setImage(serverConfirmedStateRef.current.image || null);
          setCanvas(serverConfirmedStateRef.current.canvas || {});
        }
        // Update baseVersion to the conflict version
        if (ack.version !== undefined) {
          setBaseVersion(ack.version);
        }
        // Clear pending update
        pendingUpdateRef.current = null;
      } else {
        // Error: Rollback to server-confirmed state (the state before our failed update)
        console.error("Update failed:", ack?.error || "Unknown error");
        setText1(serverConfirmedStateRef.current.text1);
        setText2(serverConfirmedStateRef.current.text2);
        setText3(serverConfirmedStateRef.current.text3);
        setImage(serverConfirmedStateRef.current.image);
        setCanvas(serverConfirmedStateRef.current.canvas || {});
        pendingUpdateRef.current = null;
      }
    });
  };

  const debouncedSendUpdate = useDebouncedCallback(sendUpdate, 400);

  const handleText1Change = (e) => {
    const val = e.target.value;
    setText1(val);
    if (socket != null) debouncedSendUpdate();
  };

  const handleText2Change = (e) => {
    const val = e.target.value;
    setText2(val);
    if (socket != null) debouncedSendUpdate();
  };

  const handleText3Change = (e) => {
    const val = e.target.value;
    setText3(val);
    if (socket != null) debouncedSendUpdate();
  };

  const handleImageChange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    try {
      const formData = new FormData();
      formData.append('image', file);
      // check if file is already an url, if yes then don't upload
      console.log(file);
      if(file.name.startsWith("http")) {
        setImage(file);
        if (socket != null) sendUpdate({ image: file });
        return;
      }
      // Upload to Cloudinary via backend
      const uploadRes = await api.post('/api/v1/windows/upload-image', formData, {
        headers: {
          'Content-Type': 'multipart/form-data'
        }
      });
      if (uploadRes.data.success) {
        const imageUrl = uploadRes.data.data.imageUrl;
        setImage(imageUrl);
        // Pass the new image URL directly to sendUpdate since state update is async
        if (socket != null) sendUpdate({ image: imageUrl });
      } else {
        console.error("Failed to upload image:", uploadRes.data.message);
      }
    } catch (error) {
      console.error("Error uploading image:", error.response?.data?.message || error.message);
    }
  };

  const handleRemoveImage = (e) => {
    e.preventDefault();
    setImage(null);
    // Pass null image directly to sendUpdate since state update is async
    if (socket != null) sendUpdate({ image: null });
    if (fileRef.current) {
      fileRef.current.value = "";
    }
  };

  const applyText1FromHistory = (value) => {
    const val = value || "";
    setText1(val);
    // Pass the new text1 value directly to debouncedSendUpdate since state update is async
    if (socket != null) debouncedSendUpdate({ text1: val });
  };

  const applyText2FromHistory = (value) => {
    const val = value || "";
    setText2(val);
    // Pass the new text2 value directly to debouncedSendUpdate since state update is async
    if (socket != null) debouncedSendUpdate({ text2: val });
  };

  const applyText3FromHistory = (value) => {
    const val = value || "";
    setText3(val);
    // Pass the new text3 value directly to debouncedSendUpdate since state update is async
    if (socket != null) debouncedSendUpdate({ text3: val });
  };

  const applyImageFromHistory = (value) => {
    const imageValue = value || null;
    console.log("applyImageFromHistory called with value: ", imageValue);
    setImage(imageValue);
    // Pass the new image value directly to sendUpdate since state update is async
    if (socket != null) sendUpdate({ image: imageValue });
  };

  const handleCanvasChange = (value) => {
    setCanvas(value);
    console.log("handleCanvasChange called with value: ", value);
    if (socket != null) debouncedSendUpdate({ canvas: value });
  };

  const applyCompleteChangesFromHistory = (data) => {
    const { text1, text2, text3, image } = data;
    setText1(text1);
    setText2(text2);
    setText3(text3);
    setImage(image);
    // Pass all values directly to debouncedSendUpdate since state updates are async
    if (socket != null) debouncedSendUpdate({ text1, text2, text3, image });
  }

  return (
    <div>
      <h1>{title}</h1>
      <input
        type="text"
        placeholder="Enter text 1"
        value={text1}
        onChange={handleText1Change}
      />
      <p>{text1}</p>
      <input
        type="text"
        placeholder="Enter text 2"
        value={text2}
        onChange={handleText2Change}
      />
      <p>{text2}</p>
      <textarea
        placeholder="Enter text 3"
        value={text3}
        onChange={handleText3Change}
      />
      <p>{text3}</p>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        onChange={handleImageChange}
      />

      <button onClick={handleRemoveImage}>Clear Image</button>

      {image && (
        <img
          src={image}
          alt="Synced"
          className="synced-image"
        />
      )}
      <div className="version-history-container">
        <h2 className="version-history-title">
          Version History
        </h2>
        {versionHistory.length === 0 ? (
          <p className="version-history-empty">No version history available</p>
        ) : (
          <>
            {versionHistory.map((versionData) => (
              <Accordion 
                key={versionData._id || versionData.version} 
                versionData={versionData} 
                versionHistoryPagination={versionHistoryPagination}
                handleText1Change={applyText1FromHistory}
                handleText2Change={applyText2FromHistory}
                handleText3Change={applyText3FromHistory}
                handleImageChange={applyImageFromHistory}
                applyCompleteChangesFromHistory={applyCompleteChangesFromHistory}
              />
            ))}
            {/* Pagination controls can be added here using versionHistoryPagination */}
          </>

        )}
      </div>
      <div className="pixi-board" style={{ width: "100%", height: "100vh", padding:0 }}>
        <PixiBoard handleCanvasChange={handleCanvasChange} canvas={canvas} setCanvas={setCanvas}/>
      </div>
    </div>
  );
};

export default SyncedWindowBase;

