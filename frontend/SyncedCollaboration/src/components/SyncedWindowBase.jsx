import { useState, useEffect, useRef, useCallback } from "react";
import { useSocket } from "../context/SocketProvider";
import { useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthProvider";
import {api} from "../api/axios";
import useDebouncedCallback from "../hooks/useDebouncedCallback";

const SyncedWindowBase = ({ title }) => {
  const location = useLocation();
  const { socket } = useSocket();
  const { auth } = useAuth();

  const [text1, setText1] = useState("");
  const [text2, setText2] = useState("");
  const [text3, setText3] = useState("");
  const [image, setImage] = useState(null);
  const [baseVersion, setBaseVersion] = useState(0);
  // const [versionHistory, setVersionHistory] = useState([]);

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
      console.log("currentWindowData: ", res.data);
      if (res.data.success) {
        const windowData = res.data.data.window;
        setText1(windowData.data.text1 || "");
        setText2(windowData.data.text2 || "");
        setText3(windowData.data.text3 || "");
        setImage(windowData.data.image || null);
        setBaseVersion(windowData.version || 0);
        serverConfirmedStateRef.current = {text1, text2, text3, image};
      } else {
        const emptyData = { text1: "", text2: "", text3: "", image: null };
        setText1("");
        setText2("");
        setText3("");
        setImage(null);
        setBaseVersion(0);
        serverConfirmedStateRef.current = emptyData;
      }
    } catch (error) {
      console.error("Error fetching latest window data:", error);
    }
  }, [location.pathname]);

  // const fetchWindowVersionHistory = useCallback(async () => {
  //   try{
  //     const windowId = location.pathname.split("/").pop();
  //     const res = await api.get(`/api/v1/windows/${windowId}/versionHistory`);
  //     console.log("windowVersionHistory: ", res.data);
  //     if (res.data.success) {
  //       const versionHistory = res.data.data.versionHistory;
  //       setVersionHistory(versionHistory);
  //     }
  //   } catch (error) {
  //     console.error("Error fetching window version history:", res.data.error);
  //   }
  // }, [location.pathname]);

  // Handle routeChanged event from server
  useEffect(() => {
    if (!socket) return;

    socket.emit("routeChanged", {
      path: location.pathname.split("/").pop(),
    });

    fetchLatestWindowData();
  }, [location.pathname, socket]);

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
  const sendUpdate = async (type, value) => {
    console.log("sendUpdate: ", type, value, "baseVersion:", baseVersion);
    if (!socket) return;
    // Store pending update
    pendingUpdateRef.current = { type, value };
   
    // Send update with current baseVersion
    socket.emit("message", {
      type,
      value,
      componentName: location.pathname.split("/").pop(),
      _id: auth?.user?._id,
      baseVersion: baseVersion,
    }, (ack) => {
      console.log("ACK received: ", ack);
      
      if (ack && ack.success) {
        // Success: Make temp UI change permanent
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
          serverConfirmedStateRef.current = {text1, text2, text3, image};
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
          // Update server-confirmed state to the conflict data
          serverConfirmedStateRef.current = {text1, text2, text3, image};
        } else {
          // If no conflict data, rollback to last server-confirmed state
          setText1(serverConfirmedStateRef.current.text1 || "");
          setText2(serverConfirmedStateRef.current.text2 || "");
          setText3(serverConfirmedStateRef.current.text3 || "");
          setImage(serverConfirmedStateRef.current.image || null);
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
        pendingUpdateRef.current = null;
      }
    });
  };

  const debouncedSendUpdate = useDebouncedCallback(sendUpdate, 400);

  const handleText1Change = (e) => {
    const val = e.target.value;
    setText1(val);
    if (socket != null) debouncedSendUpdate("text1", val);
  };

  const handleText2Change = (e) => {
    const val = e.target.value;
    setText2(val);
    if (socket != null) debouncedSendUpdate("text2", val);
  };

  const handleText3Change = (e) => {
    const val = e.target.value;
    setText3(val);
    if (socket != null) debouncedSendUpdate("text3", val);
  };

  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const base64Image = reader.result;
      setImage(base64Image);
      if (socket != null) sendUpdate("image", base64Image);
    };

    reader.readAsDataURL(file);
  };

  const handleRemoveImage = (e) => {
    e.preventDefault();
    setImage(null);
    if (socket != null) sendUpdate("image", null);
    if (fileRef.current) {
      fileRef.current.value = "";
    }
  };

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
          style={{ maxWidth: "100%", marginTop: "10px" }}
        />
      )}
    </div>
  );
};

export default SyncedWindowBase;

