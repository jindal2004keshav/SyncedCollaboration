// hooks/useDebouncedCallback.js
import { useRef, useEffect, useCallback } from "react";

export default function useDebouncedCallback(callback, delay = 400) {
  const cbRef = useRef(callback);
  const timeoutRef = useRef(null);

  useEffect(() => {
    cbRef.current = callback;
  }, [callback]);

  const debouncedFn = useCallback((...args) => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);

    timeoutRef.current = setTimeout(() => {
      cbRef.current(...args);
    }, delay);
  }, [delay]);

  // cleanup on unmount
  useEffect(() => {
    return () => timeoutRef.current && clearTimeout(timeoutRef.current);
  }, []);

  return debouncedFn;
}
