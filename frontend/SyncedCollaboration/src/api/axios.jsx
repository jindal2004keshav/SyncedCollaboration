import axios from "axios";

// In Vite, environment variables must be prefixed with VITE_ to be accessible
const baseURL = import.meta.env.VITE_BASE_URL;
console.log("baseURL: ", baseURL);

const api = axios.create({
    baseURL: baseURL,
    withCredentials: true,
});


const setupInterceptors = (setAuth, navigate) => {
  api.interceptors.response.use(
    (res) => res,
    (err) => {
      const status = err?.response?.status;
      
      if (status === 401) {
        // cookie expired / invalid
        setAuth({ user: null });
        
        // optional redirect
        if (navigate) navigate("/login", { replace: true });
      }

      return Promise.reject(err);
    }
  );
};


export {api, setupInterceptors};