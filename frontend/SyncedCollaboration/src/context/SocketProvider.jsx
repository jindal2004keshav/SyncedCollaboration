import {createContext, useContext, useEffect, useState} from "react";
import {io} from "socket.io-client";
import { useAuth } from "./AuthProvider";

const SocketContext = createContext(null);

export const useSocket = () => useContext(SocketContext);

export const SocketProvider = ({children}) => {
  const [socket, setSocket] = useState(null);
  const {auth} = useAuth();

  const sendSelectionChange = (message) => {
    if(socket && socket.connected) {
      socket.emit("selectionChange", message);
    } else {
      console.warn("SocketProvider: Cannot send selectionChange - socket not connected", { socket: !!socket, connected: socket?.connected });
    }
  }

  useEffect(() => {

    if(!auth.user) return;
    const baseURL = import.meta.env.VITE_BASE_URL;

    const s = io(baseURL, {
    });

    setSocket(s);

    s.on("connect", () => {
      setSocket(s);

    })

    s.on("disconnect", () => {
      setSocket(null);
    })

    return () => {
      s.disconnect();
    }
  }, [auth.user]);

  return (
    <SocketContext.Provider value={{socket, sendSelectionChange}}> 
      {children}
    </SocketContext.Provider>
  )
}