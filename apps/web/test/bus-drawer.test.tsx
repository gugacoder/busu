/*
  SOBRA DE DEPURAÇÃO: este arquivo nasceu como teste temporário e eu não posso apagar nem mover arquivos.
  Ficou com um teste de verdade (a gaveta sozinha, fora da tela), para não ser peso morto.
  Pode ser apagado, ou renomeado para "bus-drawer.test.tsx", por quem tiver essa permissão.
*/
import { fireEvent, render, screen } from "@testing-library/preact";
import { useState } from "preact/hooks";
import { expect, it } from "vitest";
import { EMPTY_STATE } from "../src/journeys/controller.ts";
import { SAMPLE_JOURNEYS, SAMPLE_NOW, sampleReal } from "../src/journeys/sample-data.ts";
import { BusDrawer } from "../src/pages/BusDrawer.tsx";

it("a gaveta sozinha: abre com o foco em Fechar, Esc fecha e o foco volta para quem abriu", async () => {
  const data = sampleReal();
  function Host() {
    const [open, setOpen] = useState(false);
    return (
      <div>
        <button id="abre" onClick={() => setOpen(true)}>
          abrir
        </button>
        {open && (
          <BusDrawer
            journey={SAMPLE_JOURNEYS[0]!}
            line="151"
            state={{ ...EMPTY_STATE, data }}
            now={SAMPLE_NOW}
            online
            onClose={() => setOpen(false)}
            onToggleMine={() => {}}
          />
        )}
      </div>
    );
  }
  render(<Host />);
  const opener = document.getElementById("abre")!;
  opener.focus();
  fireEvent.click(opener);
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Fechar" }));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  await Promise.resolve();
  expect(document.activeElement).toBe(opener);
});

it("na vitrine (embutida) a gaveta não toma o foco nem cobre a página", () => {
  render(
    <BusDrawer
      journey={SAMPLE_JOURNEYS[0]!}
      line="151"
      state={{ ...EMPTY_STATE, data: sampleReal() }}
      now={SAMPLE_NOW}
      online
      onClose={() => {}}
      onToggleMine={() => {}}
      embedded
    />,
  );
  expect(document.querySelector(".drw-back")).toBeNull();
  expect(screen.getByRole("dialog").hasAttribute("aria-modal")).toBe(false);
  expect(document.activeElement).toBe(document.body);
});
