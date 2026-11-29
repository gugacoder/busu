import { useEffect, useState } from "preact/hooks";

function isOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine;
}

/** false quando o aparelho avisa que está sem rede (navigator.onLine + eventos online/offline). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(isOnline);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    setOnline(isOnline());
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}
