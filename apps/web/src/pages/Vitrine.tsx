import { useState } from "preact/hooks";
import { Badge, BusCompactRow, BusRow, LineNumber } from "../components/bus.tsx";
import { Banner, Button, Loading, Segmented } from "../components/controls.tsx";
import { EmptyState, PageHeader } from "../components/page.tsx";
import { seedDevJourneys } from "../journeys/dev-seed.ts";
import { useQueryParam } from "../router/router.tsx";
import { JourneysOverlay, JourneysShowcase } from "./VitrineJourneys.tsx";
import { ExploreOverlay, ExploreShowcase } from "./VitrineExplore.tsx";
import { NewRouteOverlay, NewRouteShowcase } from "./VitrineNewRoute.tsx";

/** Todos os componentes de base, num tema fixo (o atributo data-theme vale para o bloco inteiro). */
function Sample({ theme }: { theme: "light" | "dark" }) {
  const [side, setSide] = useState<"far" | "near">("far");
  return (
    <div class="vit-theme" data-theme={theme}>
      <div class="vit">
        <h2>Número da linha</h2>
        <div class="vit-row">
          <LineNumber number="151" />
          <LineNumber number="105" isNew />
          <LineNumber number="S01" />
        </div>
      </div>

      <div class="vit">
        <h2>Selos</h2>
        <div class="vit-row">
          <Badge kind="live" />
          <Badge kind="tab" />
          <Badge kind="old" />
        </div>
      </div>

      <div class="vit">
        <h2>Linha de ônibus: de verdade, tabela, dado antigo</h2>
        <BusRow
          kind="live"
          line="151"
          label="previsão"
          value="14:08"
          sub="a 5 pontos · visto há 40 s"
          mayErr
          direction="Filgueiras → Passos"
          drop="desce na Av. Rio Branco · a 270 m"
        />
        <BusRow
          kind="tab"
          line="103"
          isNew
          label="tabela"
          value="14:25"
          direction="Centro / Filgueiras"
          drop="desce na Av. Getúlio Vargas · a 140 m"
        />
        <BusRow
          kind="old"
          line="105"
          label="tabela"
          value="14:16"
          sub="tabela guardada hoje às 07:10"
          direction="Centro / Filgueiras"
        />
      </div>

      <div class="vit">
        <h2>Linha compacta</h2>
        <BusCompactRow
          kind="live"
          line="766"
          value="a 1 ponto"
          sub="previsão 21:32"
          note="desce a 100 m da rodoviária · visto há 30 s"
        />
        <BusCompactRow kind="tab" line="640" value="22:05" direction="Rodoviária / Via Dr. Romualdo" note="no terminal" />
      </div>

      <div class="vit">
        <h2>Seletor de dois lados</h2>
        <Segmented
          label="Onde você está"
          value={side}
          onChange={setSide}
          options={[
            { value: "far", label: "Longe · a hora", hint: "você está a 650 m dele" },
            { value: "near", label: "No ponto · os pontos" },
          ]}
        />
      </div>

      <div class="vit">
        <h2>Botões</h2>
        <Button variant="primary">Guardar este trajeto</Button>
        <Button hint="dado das 13:58:20">↻ Atualizar</Button>
        <div class="vit-row">
          <Button variant="primary" inline>
            Principal
          </Button>
          <Button inline>Secundário</Button>
          <Button inline disabled>
            Desligado
          </Button>
        </div>
      </div>

      <div class="vit">
        <h2>Faixa de aviso</h2>
        <Banner kind="warn" title="Sem rede.">
          Mostrando o que eu sabia às 13:52.
        </Banner>
        <Banner kind="error" title="Não consegui buscar." action={{ label: "Tentar de novo", onClick: () => {} }}>
          O servidor não respondeu.
        </Banner>
        <Banner kind="info" title="Versão nova." action={{ label: "Atualizar agora", onClick: () => {} }}>
          Ela só entra quando você tocar.
        </Banner>
      </div>

      <div class="vit">
        <h2>Carregando e vazio</h2>
        <Loading rows={2} />
        <EmptyState title="Nenhum trajeto ainda">Guarde o primeiro em Novo trajeto.</EmptyState>
      </div>
    </div>
  );
}

export function Vitrine() {
  const gallery = useQueryParam("galeria");
  const only = useQueryParam("so");
  const [seeded, setSeeded] = useState<string | null>(null);
  return (
    <>
      <PageHeader title="Vitrine" />
      <div class="vit">
        <h2>Semente de desenvolvimento</h2>
        <Button
          onClick={() => {
            const n = seedDevJourneys();
            setSeeded(n === 0 ? "os trajetos de exemplo já estavam guardados" : `${n} trajeto(s) de exemplo guardado(s)`);
          }}
          {...(seeded ? { hint: seeded } : {})}
        >
          Semear trajetos de exemplo
        </Button>
      </div>
      <JourneysShowcase />
      <NewRouteShowcase />
      <ExploreShowcase />
      <Sample theme="light" />
      <Sample theme="dark" />
      {(gallery === "light" || gallery === "dark") &&
        (only === "explorar" ? <ExploreOverlay theme={gallery} /> : only === "novo" ? <NewRouteOverlay theme={gallery} /> : <JourneysOverlay theme={gallery} only={only} />)}
    </>
  );
}
