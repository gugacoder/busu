/*
  Cliente da rota de endereços. Quem responde é o servidor do app, que pergunta ao OpenStreetMap
  (Photon) e manda para lá só o texto digitado. O pedido e o cache da sessão são os de places.ts.
*/
/** A partir de quantas letras a caixa de endereço busca. */
export const GEOCODE_MIN_CHARS = 3;
/** Quanto a digitação precisa parar antes de a busca sair. */
export const GEOCODE_DEBOUNCE_MS = 350;

export const geocodeUrl = (q: string) => `/api/geocode?q=${encodeURIComponent(q)}`;
