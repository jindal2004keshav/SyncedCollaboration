import { useState, useEffect, useRef } from "react";
import { useSocket } from "../context/SocketProvider";
import { useLocation } from "react-router-dom";

const SyncedWindow2 = () => {
    const location = useLocation();
    const {socket} = useSocket();
    
    const [text1, setText1] = useState("");
    const [text2, setText2] = useState("");     
    const [text3, setText3] = useState("");
    const [image, setImage] = useState(null);

    const fileRef = useRef(null);

    const latestRef = useRef({text1, text2, text3, image});

    useEffect(() => {
        latestRef.current.text1 = text1;
        latestRef.current.text2 = text2;
        latestRef.current.text3 = text3;
        latestRef.current.image = image;
    }, [text1, text2, text3, image]);

    useEffect(() => {
        if (!socket) return;

        socket.emit("routeChanged", {
        path: location.pathname,
        });
    }, [location.pathname, socket]);

    useEffect(() => {
        if (!socket) return;

        const handleDataRequest = () => {
            console.log("data requested received from server: ", latestRef.current);
           
            const syncData = {
                text1 : latestRef.current.text1,
                text2 : latestRef.current.text2,
                text3 : latestRef.current.text3,
                image : latestRef.current.image,
                componentName: location.pathname,
            }
            socket.emit("syncData", syncData);
        }

        const handleMessage = (data) => {
            console.log("called received: ", data);
            try {
                if (data.isSyncData === true) {
                    handleDataRequest();
                    return;
                }
                if (data.type === 'text1') setText1(data.value);
                if (data.type === 'text2') setText2(data.value);
                if (data.type === 'text3') setText3(data.value);
                if(data.type === 'image') setImage(data.value);
            } catch (error) {
                console.error("Failed to parse message:", error);
            }
        };

        const handleSyncData = (data) => {
            console.log("sync data received from server: ", data)
            if (data.text1 !== undefined || data.text2 !== undefined || data.text3 !== undefined || data.image !== undefined && data.componentName === location.pathname) {
                setText1(data.text1 || "");
                setText2(data.text2 || "");
                setText3(data.text3 || "");
                setImage(data.image || null);
            }
        }

        socket.on('message', handleMessage);
        socket.on('syncData', handleSyncData);

        return () => {
             if (socket) {
                 socket.off('message', handleMessage);
                 socket.off('syncData', handleSyncData);
             }
        };
    }, [socket]); 

    const sendUpdate = (type, value) => {
        console.log("sendUpdate: ", type, value);
        if (socket) {
            socket.emit("message", { type, value, componentName: location.pathname });
        }
    };

    const handleText1Change = (e) => {
        const val = e.target.value;
        setText1(val);
        if(socket != null) sendUpdate('text1', val);
    };

    const handleText2Change = (e) => {
        const val = e.target.value;
        setText2(val);
        if(socket != null) sendUpdate('text2', val);
    };

    const handleText3Change = (e) => {
        const val = e.target.value;
        setText3(val);
        sendUpdate('text3', val);
    };

    const handleImageChange = (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = () => {
            const base64Image = reader.result;
            setImage(base64Image);
            if(socket != null) sendUpdate("image", base64Image);
        };

        reader.readAsDataURL(file);
    };

    const handleRemoveImage = (e) => {
        e.preventDefault();
        setImage(null);
        if(socket != null) sendUpdate("image", null);
        if(fileRef.current) {
            fileRef.current.value = "";
        }
    };


    return (
        <div>
            <h1>Synced Window2</h1>
            <input type="text" placeholder="Enter text 1" value={text1} onChange={handleText1Change}/>
            <p>{text1}</p>
            <input type="text" placeholder="Enter text 2" value={text2} onChange={handleText2Change}/>
            <p>{text2}</p>
            <textarea placeholder="Enter text 3" value={text3} onChange={handleText3Change}/>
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
    )
}

export default SyncedWindow2;