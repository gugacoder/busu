[← índice da frente](README.md)

# Desenho de tela: Novo trajeto

App: Busu · Data: 29/11/2026 · Rota: `/novo`

Folha da skill `mobile-first-app`, preenchida antes de escrever a tela. O desenho vem de `04-preview/v2.html` (seção "Guardar um trajeto"); as decisões do dono estão em `05-decisoes-do-dono.md`. Esta folha também cobre a gaveta pequena de **editar um trajeto**, que mora em Meus trajetos.

## O que mudou em 29/11: a entrada por endereço

O dono pediu que origem e destino sejam ditos por **endereço** ou apontando num **mapa**, porque os nomes do cadastro dos ônibus são ruins (`05-decisoes-do-dono.md`, "O Explorar e a entrada por endereço"). O componente é o mesmo do Explorar (a caixa de endereço, descrita em `08-desenho-explorar.md`, regras 8 e 10 a 13). Aqui mudou:

- **Passo 1, "não estou lá".** O botão "buscar pelo nome" e a busca no cadastro dos ônibus (`/api/places/search`) saíram. No lugar, uma **caixa de endereço** sempre à vista, com "apontar no mapa" e os lugares guardados ("Casa", "Trabalho"). Escolhido o lugar, a lista de pontos em volta dele é a mesma de antes.
- **Passo 2, "para onde".** A lista de bairros do caminho continua (ela vem do cadastro, e é a única que diz por onde o ônibus passa). Entrou um botão para quem prefere dizer o **endereço de chegada**: ele leva ao Explorar com esta saída, e de lá "Guardar este trajeto" volta ao passo do nome. Não foi feito um segundo caminho de destino por endereço dentro deste fluxo.
- **A gaveta de editar um trajeto** não mudou: ela só renomeia e remove, não escolhe lugar.
- **A regra 3 mudou**: agora há mapa de ruas, mas só para apontar o lugar de onde se sai.
- **A URL**: `q` deixou de ser o texto digitado e passou a ser o nome do lugar escolhido.

## 1. O trabalho da pessoa

- Tarefa principal: guardar, uma vez, "de onde eu saio" e "aonde eu quero chegar", com o nome que eu der. As linhas vêm sozinhas.
- Em que situação ela usa: de preferência parada no ponto, com o celular numa mão; ou em casa, antes de sair. É uma tarefa rara (uma vez por trajeto), mas quem erra aqui erra todos os dias depois.
- Ações primárias (1 ou 2): escolher (o ponto, o destino); continuar.
- Ações secundárias (até 4): voltar um passo; dizer um lugar pelo endereço ou no mapa; procurar pontos mais longe; desmarcar uma linha.
- Raras, escondidas em menu: nenhuma.
- O que precisa sobreviver a um recarregar (vai para a URL): o passo e tudo o que já foi escolhido (onde procurei, os pontos, o destino, as linhas desmarcadas, o nome).

## 2. Dores e ruído

- Onde ela se confunde hoje: não sabe o nome do ponto, só onde ele é; os dois lados da rua têm o mesmo endereço e vão para lados opostos; o nome da linha não diz aonde ela quer ir (pega a linha do bairro X querendo ir para Y, que está no caminho); "ida" e "volta" não dizem nada.
- Essencial: em cada ponto, **o que passa nele e para onde**; no destino, **os bairros do caminho** com as linhas que chegam a cada um; o nome dela.
- Ruído, sai da tela: escolher linha primeiro; escolher "ida ou volta"; lista de todos os pontos da linha; os nomes do cadastro dos ônibus como jeito de dizer de onde se sai. (O mapa de ruas entrou em 29/11, autorizado pelo dono, só para apontar o lugar.)

## 3. O celular (~360)

Cinco ou seis passos, um por tela (o passo "em que parte" só existe quando o bairro escolhido tem mais de uma rua). Cada tela faz uma coisa. Embaixo, no polegar, sempre os mesmos dois botões: **Voltar** e **Continuar** (no último, **Guardar**).

1. **De onde.** Dois caminhos, nesta ordem: "Estou no ponto agora" (pede a localização só depois do toque) e a caixa de endereço "Não estou lá: de onde você sai" (endereço pelo OpenStreetMap, pino no mapa ou lugar guardado; os pontos são procurados a até 300 m do lugar). Os dois terminam na mesma lista de pontos perto, cada um com a distância e, em destaque, o que passa nele e para onde. Pode marcar mais de um. Um ponto sozinho a menos de 30 m já vem marcado (só para quem está no lugar). Enquanto a caixa está aberta, a lista de pontos do lugar anterior some.
2. **Para onde.** Os bairros do caminho a partir dos pontos marcados, com filtro por texto no topo. Cada um diz quantas linhas chegam lá e quais. **A lista segue o caminho do ônibus** (o primeiro é o mais perto do embarque), e a tela diz isso numa linha; as ruas sem bairro vêm no fim, sob um subtítulo. Acima da lista, "Prefiro dizer o endereço de chegada, ou apontar no mapa" leva ao Explorar com a saída já preenchida.
3. **Em que parte do bairro** (só com mais de uma rua; o título é "Centro: em que parte?", que não precisa de artigo). As ruas do bairro por onde os ônibus passam, cada uma com as linhas dela, e "tanto faz, qualquer parte". Escolhida a rua, o destino guardado passa a ser a coordenada dela e o nome fica "Bairro · Rua"; "tanto faz" mantém o bairro.
4. **As linhas.** As do bairro inteiro. Com uma rua escolhida, as que passam nela vêm marcadas como "minhas" e as outras desmarcadas; sem rua, todas marcadas. Dá para mudar. Nenhuma chamada ao vivo.
5. **O nome.** Um campo, duas sugestões tocáveis, e as linhas com o destino da base, pequenas, para conferir.
6. **Confirmar.** O trajeto como vai aparecer, e "Guardar". Grava e leva para Meus trajetos, já nesse trajeto.

- O que aparece sem toque nenhum: em cada passo, a pergunta do passo e as opções.
- O que fica embaixo, no polegar: Voltar e Continuar; a barra de navegação do app.
- O que sobe como gaveta: guardar um lugar com nome e renomear ou remover um lugar guardado (as da caixa de endereço). O mapa de apontar cobre a tela inteira. (A edição de um trajeto, em Meus trajetos, é uma gaveta pequena.)
- Carregando: esqueleto no lugar da lista, com a frase do que está sendo buscado.
- Vazio: nenhum ponto perto ("Não achei ponto a 150 m", com o botão para procurar até 300 m, depois 600 m); endereço não achado ("Não achei esse endereço", com o botão de apontar no mapa).
- Erro: faixa de erro dizendo que o servidor do app não respondeu, com "Tentar de novo". As rotas de pontos e bairros não falam com a base da cidade; a de endereços fala com o OpenStreetMap, e quando é ele que falha a faixa diz isso e oferece o mapa.
- Sem rede: este fluxo precisa de rede; a tela diz isso e não deixa continuar no passo que busca. A caixa de endereço não busca, e diz por quê.
- Localização negada ou sem sinal: explica, e a caixa de endereço já abre.
- Esboço do passo 1, com a lista aberta:

```
┌──────────────────────────────────────┐
│ Novo trajeto                         │
│ PASSO 1 DE 5                         │
│ De onde você sai?                    │
│ [ ◎ Estou no ponto agora ]           │
│ Não estou lá: de onde você sai       │
│ ┌───────────────────────────┬─────┐  │
│ │ Rua, número ou nome do lu…│mapa │  │
│ └───────────────────────────┴─────┘  │
│ 2 PONTOS A ATÉ 150 M                 │
│      ·B                              │
│  você◦   ·A      (norte para cima)   │
│ ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓ │
│ ┃ ✓ A · aqui                       ┃ │
│ ┃ Rua Orlando Riani 336            ┃ │
│ ┃ daqui: 151 → Passos              ┃ │
│ ┃ 103, 105, 109 → Centro           ┃ │
│ ┃ 100 → Santa Luzia                ┃ │
│ ┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛ │
│ ┌──────────────────────────────────┐ │
│ │ ☐ B · a 56 m                     │ │
│ │ Rua Orlando Riani 597            │ │
│ │ daqui: 100, 103, 105 → Filgueiras│ │
│ └──────────────────────────────────┘ │
├──────────────────────────────────────┤
│ [ Cancelar ]         [ Continuar ]   │
├──────────────────────────────────────┤
│ Meus trajetos │ + Novo │ Explorar    │
└──────────────────────────────────────┘
```

**O conceito** (elementos e como se agrupam): um assistente de cinco perguntas, cada uma com a sua lista de opções. A pessoa nunca escolhe "linha" nem "sentido": escolhe um ponto (pelo que passa nele e para onde) e um bairro do caminho; o sentido sai dos dois.

Regras que a tela obedece:

1. A localização só é pedida depois do toque em "Estou no ponto agora".
2. Em cada ponto, "para onde" vem antes do endereço na leitura: é o que desempata os dois lados da rua. Primeiro uma linha curta com o sentido pelos próximos bairros ("sentido Grama e Granjas Betania"), quando a maioria das linhas do ponto segue para lá; depois o que passa e onde termina ("daqui: 103, 105, 109 → Centro").
3. **(mudou em 29/11)** Há mapa de ruas, mas só para **apontar o lugar de onde se sai** ("mapa", dentro da caixa de endereço; o desenho é o da regra 11 de `08-desenho-explorar.md`). A escolha do ponto continua sendo pela lista: o esquema de bolinhas mostra a posição relativa dos pontos, com o norte para cima, e a lista é o caminho principal. Antes não havia mapa nenhum; o dono autorizou o OpenStreetMap em 29/11.
4. Avançar um passo empilha uma entrada no histórico: o voltar do aparelho recua um passo. Escolher dentro do passo não empilha.
5. Recarregar em qualquer passo refaz a tela a partir da URL.
6. Nada do trajeto é gravado antes do "Guardar". (Um lugar com nome, "Casa", é outra coisa: fica guardado quando a pessoa pede, na caixa de endereço, e os lugares usados há pouco são os mesmos do Explorar.)
7. **(nova em 29/11)** A saída dita por endereço é uma coordenada com um nome. Trocar o lugar desfaz os pontos marcados, o destino e as linhas; só dar um nome ao lugar (guardar como "Casa") não desfaz nada.

### A gaveta de editar um trajeto (em Meus trajetos)

Um botão "Editar" ao lado do nome do trajeto em destaque abre uma gaveta pequena, de baixo: o campo do nome com "Guardar o nome", e "Remover este trajeto", que pede confirmação na própria gaveta antes de apagar. Fecha por Fechar, `Esc` e toque fora.

## 4. Os tiers largos

Desenho futuro; aqui só os elementos e uma frase por tier.

Elementos da página (saem do passo 3):

- indicador de passo ("passo 3 de 6"; o total acompanha) e a pergunta do passo
- escolha da parte do bairro: as ruas, com as linhas de cada uma, e "tanto faz"
- escolha do caminho de origem: "estou no ponto agora" / a caixa de endereço "não estou lá"
- caixa de endereço (a mesma do Explorar): campo, "mapa", "guardar", sugestões (guardados, endereços, usados há pouco), mapa de apontar, gavetas dos lugares guardados
- no passo "para onde": o botão que leva ao Explorar para dizer o endereço de chegada
- esquema de posição relativa dos pontos
- lista de pontos: marca, letra, distância, endereço curto, o que passa e para onde
- "procurar mais longe"
- filtro de destino e a lista de bairros do caminho, com as linhas de cada um
- lista de linhas que servem, com a marca "minha"
- campo do nome e sugestões
- resumo do trajeto
- voltar, continuar, guardar
- avisos: localização negada, nenhum ponto, endereço não achado, erro do serviço de endereços, erro, sem rede
- gaveta de editar: nome, guardar, remover com confirmação

### Tablet (1024)
Os passos lado a lado em duas colunas: à esquerda a pergunta atual, à direita o resumo do que já foi escolhido, sempre visível.

### Desktop (1440)
Tudo numa página só, em três colunas (de onde, para onde, linhas e nome), que se preenchem da esquerda para a direita; a edição de um trajeto vira painel lateral.

### TV / tela larga (2560)
Não é tela de TV: guardar um trajeto pede toque e digitação. Fica o desenho do desktop, centrado.

## URL

- Caminho: `/novo`
- Query: `passo` (`de-onde`, `para-onde`, `parte`, `linhas`, `nome`, `confirmar`); `rua` (a rua escolhida dentro do bairro, ou `*` para "tanto faz"); para um rascunho pronto vindo do Explorar, `destEm`, `destNome`, `linhas` e `raioDe` (o raio em que a origem procurou pontos lá; vai guardado com o trajeto, que nesse caso tem a origem como lugar, sem pontos fixos); `modo` (`aqui` = pela localização, `busca` = por endereço, mapa ou lugar guardado), `q` (**mudou em 29/11**: o nome do lugar escolhido, que a caixa mostra ao recarregar; antes era o texto digitado), `at` (onde procurei os pontos, `lat,lng`) e `raio`; `pts` (os pontos marcados); `dest` (o destino); `fora` (linhas desmarcadas); `nome`.
- Desvios (da página / livres): o filtro de texto do passo "para onde" não vai para a URL (é só um atalho de leitura). O texto que está sendo digitado na caixa de endereço, o mapa aberto e as gavetas dos lugares guardados também ficam fora (o mapa aberto ocupa uma entrada do histórico: o voltar do aparelho o fecha).

## Portão

- [ ] Validação e retorno das ações
- [ ] Carregando, vazio, erro, sem rede
- [ ] Visto em ~360 · 1024 · 1440 · 2560 (neste passo, só o celular)
- [ ] Nada esticado fora do celular; sem deserto no meio
- [ ] Estado visível na URL
- [ ] Cor por token; ícone com rótulo
