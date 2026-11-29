import { useEffect, useState } from "preact/hooks";

/*
  A régua de tier de quatro posições (mobile-first-app, references/tiers.md).
  Decide pela largura CSS disponível ao layout. Prefira resolver o layout em CSS;
  use esta régua só quando a ESTRUTURA muda entre tiers (gaveta no celular, painel no desktop).
  O breakpoint de TV (160rem = 2560px) também está declarado em src/styles/tokens.css.
*/
export type Tier = "mobile" | "tablet" | "desktop" | "wide";

export function tierOf(width: number): Tier {
  return width < 768 ? "mobile" : width < 1280 ? "tablet" : width < 2560 ? "desktop" : "wide";
}

function currentTier(): Tier {
  return typeof window === "undefined" ? "mobile" : tierOf(window.innerWidth);
}

export function useTier(): Tier {
  const [tier, setTier] = useState<Tier>(currentTier);
  useEffect(() => {
    const onResize = () => setTier(currentTier());
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return tier;
}
