import {createContext, useContext, useEffect, useState} from "react";
import {io} from "socket.io-client";

const SocketContext = createContext(null);

export const useSocket = () => useContext(SocketContext);

export const SocketProvider = ({children}) => {
  const [socket, setSocket] = useState(null);

  useEffect(() => {
    const s = io("http://localhost:8080", {
    });

    setSocket(s);

    s.on("connect", () => {
      setSocket(s);
      // s.emit("requireData", {});
    })

    s.on("disconnect", () => {
      setSocket(null);
    })

    return () => {
      s.disconnect();
    }
  }, []);

  return (
    <SocketContext.Provider value={{socket}}> 
      {children}
    </SocketContext.Provider>
  )
}