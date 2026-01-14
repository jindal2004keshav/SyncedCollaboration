import { createContext, useContext, useEffect, useState } from "react";
import {api, setupInterceptors} from "../api/axios";
import { useNavigate } from "react-router-dom";

const AuthContext = createContext();
export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }) => {
  const [auth, setAuth] = useState({ user: null });
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    const id = setupInterceptors(setAuth, navigate);
    return () => {
      api.interceptors.response.eject(id);
    };
  }, []);


  useEffect(() => {
    const loadUser = async () => {
      try {
        const res = await api.get("/api/v1/users/me");
        setAuth({ user: res.data.data.user });
      } catch (err) {
        setAuth({ user: null });
      } finally {
        setIsLoading(false);
      }
    };

    loadUser();
  }, []);

  const logout = async () => {
    try {
      await api.post("/api/v1/users/logout");
    } catch (err) {
      console.error("Logout error:", err);
    } finally {
      // Clear auth state regardless of API call success
      setAuth({ user: null });
      navigate("/login", { replace: true });
    }
  };

  return (
    <AuthContext.Provider value={{ auth, setAuth, isLoading, logout }}>
      {children}
    </AuthContext.Provider>
  );
};
