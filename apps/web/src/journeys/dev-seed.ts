/*
  SEMENTE DE DESENVOLVIMENTO. Não entra sozinha em lugar nenhum: é um botão na vitrine
  ("semear trajetos de exemplo", em src/pages/Vitrine.tsx). Para remover: apague este arquivo e o botão.
  Quem abre o app sem trajetos vê o estado vazio de verdade, que leva a /novo.
*/
import { readJourneys, saveJourneys, type SavedJourney } from "./saved.ts";

const ORLANDO_RIANI = { lat: -21.66901207, lng: -43.30947113 };
const CENTRO = { lat: -21.75901604, lng: -43.34794617 };

export const DEV_JOURNEYS: SavedJourney[] = [
  {
    id: "descendo",
    nickname: "Descendo",
    origin: { name: "Rua Orlando Riani, 336", ...ORLANDO_RIANI, stopIds: [28325262] },
    destination: { name: "Centro", ...CENTRO },
    destinationRadiusM: 400,
    myLines: ["151", "100"],
  },
  {
    id: "voltando",
    nickname: "Voltando",
    // o ponto de embarque no Centro ainda não foi escolhido: só a coordenada, sem stopIds
    origin: { name: "Centro", ...CENTRO, stopIds: [] },
    destination: { name: "Filgueiras", ...ORLANDO_RIANI },
    destinationRadiusM: 400,
    myLines: ["151", "100"],
  },
];

/** Acrescenta os trajetos de exemplo que ainda não existem (pelo id). Devolve quantos entraram. */
export function seedDevJourneys(): number {
  const saved = readJourneys();
  const missing = DEV_JOURNEYS.filter((d) => !saved.some((j) => j.id === d.id));
  if (missing.length > 0) saveJourneys([...saved, ...missing]);
  return missing.length;
}
