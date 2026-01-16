import {createContext, useContext, useEffect, useState} from "react";
import {io} from "socket.io-client";
import { useAuth } from "./AuthProvider";

const SocketContext = createContext(null);

export const useSocket = () => useContext(SocketContext);

export const SocketProvider = ({children}) => {
  const [socket, setSocket] = useState(null);
  const {auth} = useAuth();
  useEffect(() => {

    if(!auth.user) return;

    const s = io("http://localhost:8080", {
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
    <SocketContext.Provider value={{socket}}> 
      {children}
    </SocketContext.Provider>
  )
}