[← índice da frente](../README.md)

# 4. Brainstorm: conceitos de tela (celular)

> **Nota de 28/11, 21h:** este arquivo é o registro do primeiro passo. Depois dele duas coisas foram conferidas na base e mudam o que está escrito aqui: as linhas não terminam no Centro (151: Filgueiras → Passos; 100: Filgueiras → Santa Luzia) e as suposições "a" e "b" foram conferidas (ver `dados-por-historia.md` e as correções no fim de `../02-inventario.md`). O preview em `../04-preview/index.html` já está corrigido e vale sobre este texto.

Rascunho para escolha, de 28/11. Nada aqui está decidido: são opções. Só o celular (~360 px); tablet, desktop e TV vêm depois, desenhados do zero a partir da **lista de elementos** de cada conceito, que por isso vale tanto quanto o esboço.

Como ler:

- **H1 a H9** são as nove histórias essenciais de `03-historias.md`; H10 a H15 são as de depois. Toda ideia aponta a história que atende.
- Nos esboços, os horários, o número de pontos e os endereços do Centro são **inventados para o desenho**. Vêm do inventário: as linhas 151 e 100, o ponto final na Rua Orlando Riani, o carro 912, as 7 e 8 saídas por dia.
- Os quatro conceitos diferem na **pergunta que organiza a tela**: qual ônibus (1), que horas (2), onde o ônibus está (3), onde eu estou (4).

## 0. O que vale para os quatro

**Regras que nenhum conceito pode quebrar**

- A consulta é sempre **pelo ponto guardado**, nunca pela linha: assim a variante que não passa ali nunca aparece (H8).
- Contagem regressiva ("em 8 min") **só existe com ônibus de verdade**. Horário de tabela aparece sempre como hora do relógio ("14:10") (H5).
- Todo dado na tela carrega a hora em que foi lido (H9).
- A base não aceita chamada direta de uma página web (inventário). O app precisa de um intermediário próprio. Consequência de tela: o erro tem duas origens ("o servidor do app falhou" e "a base da cidade não respondeu") e a mensagem deve dizer qual (H9).

**Quatro coisas que os conceitos supõem e que ninguém conferiu na fonte**

| # | suposição | quem depende dela |
|---|---|---|
| a | Um ponto (um `stop_id`) serve a **um só sentido** de cada linha, porque fica de um lado da rua. Deve falhar no ponto final, onde o ônibus chega e sai. | conceito 4 inteiro; jeito S2 do sentido |
| b | `departures` de um ponto devolve as passagens do **dia inteiro**, e não só as próximas. Se não devolver, a "seguinte" e a "última" saem de `timetable`, com conta de tempo até o ponto. | H7 em todos; conceito 2 inteiro |
| c | "A N pontos" é calculável: a posição do carro cai na lista ordenada de pontos da viagem. O rastreio de 28/11 fez isso com erro de até um ponto. | H6 em todos; conceito 3 inteiro |
| d | A base **não dá nome de bairro** às pontas da viagem: dá o endereço do primeiro e do último ponto. "Filgueiras" e "Centro" nos esboços são um nome que alguém terá de fornecer (ver seção 2.1). | H2 em todos |

**Elementos comuns** (aparecem em todos; não repito nas listas)

- carimbo "dado das HH:MM:SS" (H9)
- botão Atualizar, embaixo, ao alcance do polegar; puxar para baixo faz o mesmo, mas não é o único caminho (H9)
- botão Guardar, embaixo (H1)
- faixa de aviso: sem rede, erro, versão nova do app (H9)
- gaveta de baixo com o detalhe de um ônibus guardado: remover, trocar o ponto, ver a fonte da tabela (H1; H15 depois)

---

## 1. Os conceitos

### Conceito 1: "Uma resposta só"

**A ideia.** A tela inteira é de **um** ônibus guardado, em letra enorme, legível com o braço esticado e sol na tela; os outros ficam embaixo, uma linha cada. Qual deles sobe para o destaque é o último que ele olhou (mais tarde, o da hora e do lugar: H13).

**Primeira tela, com ônibus de verdade**

```text
┌────────────────────────────────────────┐
│ 151 para o Centro                      │
│ no ponto Rua Orlando Riani, 3804       │
├────────────────────────────────────────┤
│                                        │
│ A 5 PONTOS                             │
│ ônibus de verdade · visto há 40 s      │
│ previsão 14:08 (pode errar)            │
│                                        │
├────────────────────────────────────────┤
│ se perder:  16:20     última: 22:10    │
│             (os dois só tabela)        │
├────────────────────────────────────────┤
│ 100 para o Centro    14:40 só tabela   │
│ 151 para Filgueiras  a 12 pontos       │
│ 100 para Filgueiras  15:30 só tabela   │
├────────────────────────────────────────┤
│ [ Atualizar ]            [ + Guardar ] │
│ dado das 13:58:20                      │
└────────────────────────────────────────┘
```

**A mesma tela, só tabela** (muda o bloco do meio)

```text
┌────────────────────────────────────────┐
│ 151 para o Centro                      │
│ no ponto Rua Orlando Riani, 3804       │
├────────────────────────────────────────┤
│                                        │
│ 14:10                                  │
│ SÓ TABELA                              │
│ nenhum ônibus visto nesta viagem       │
│                                        │
├────────────────────────────────────────┤
│ se perder:  16:20     última: 22:10    │
│             (os dois só tabela)        │
├────────────────────────────────────────┤
│ (o resto igual)                        │
└────────────────────────────────────────┘
```

No estado real, o que é grande é a **distância** ("A 5 PONTOS"); no de tabela, a **hora** ("14:10"). A forma muda, não só a cor (H5, H6).

**Guardar um ônibus (linha, depois sentido, depois ponto)**

1. Toca em Guardar. Teclado numérico: digita "151". A lista filtra enquanto digita (H1).
2. **Sentido.** Dois botões grandes, um por sentido, cada um com as duas pontas e uma prova viva (H2):
   - "Sai de Rua Orlando Riani (Filgueiras), termina em Av. Getúlio Vargas (Centro). Agora há um ônibus neste sentido, na Rua Tal."
   - "Sai de Av. Getúlio Vargas (Centro), termina em Rua Orlando Riani (Filgueiras). Nenhum ônibus neste sentido agora."

   Nenhum botão se chama "151 - Filgueiras", nem "Ida", nem "Volta".
3. **Ponto.** Três caminhos, nesta ordem (H3):
   - "Estou no ponto agora": o celular acha os pontos **deste sentido** mais perto e mostra até dois para confirmar ("a 20 m, Rua Orlando Riani 3804"; "a 140 m, Rua Orlando Riani 3610").
   - "Marcar no mapa": o traçado deste sentido com os pontos; toca perto, o app prende no ponto mais próximo.
   - "Ver a lista": os pontos na ordem do trajeto, por endereço. É o caminho de reserva.
4. Confirma vendo o resultado como vai aparecer: "151 para o Centro, no ponto Rua Orlando Riani 3804. Próximo: 14:10." (H1).

**Elementos da página**

- identidade do ônibus em destaque: número, "para onde", ponto
- bloco da resposta, em duas formas: distância + idade do GPS + previsão com ressalva (real) / hora + "SÓ TABELA" (tabela)
- linha "se perder": seguinte e última de hoje
- lista curta dos outros guardados: uma linha cada, com a mesma gramática real/tabela
- comuns (seção 0)

**Histórias**

| história | atende | por quê |
|---|---|---|
| H1 guardar | bem | fluxo de 4 passos; fica lá ao reabrir |
| H2 sentido | bem | pontas + prova viva |
| H3 ponto sem nome | bem | "estou no ponto" e mapa |
| H4 sem toque | bem para o destaque | os outros respondem em uma linha; se o destaque for o errado, o olho tem de descer |
| H5 confiar | bem | a forma da tela muda |
| H6 onde está | bem | é a maior letra da tela |
| H7 custo de perder | mal para os outros | só o destaque mostra seguinte e última |
| H8 só o meu ponto | bem | consulta por ponto |
| H9 sinal ruim | bem | um carimbo, uma faixa |

**Risco principal.** O destaque errado. Com quatro ônibus guardados, a tela acerta um em quatro por sorte; enquanto a H13 não existir, a pessoa procura na lista de baixo o que queria ver em cima, e as linhas de baixo não têm espaço para a H7.

---

### Conceito 2: "O dia inteiro"

**A ideia.** Com 7 ou 8 saídas por dia, o dia inteiro de um ônibus cabe numa régua: cada ônibus guardado é uma faixa com todas as passagens de hoje no ponto dele, e um traço marcando o agora. A pergunta "quando passa" e a pergunta "e se eu perder" são respondidas pelo mesmo desenho.

**Primeira tela** (os dois estados aparecem juntos: a 1ª e a 3ª faixas têm ônibus de verdade, a 2ª é só tabela)

```text
┌────────────────────────────────────────┐
│ Hoje, sábado · agora 13:58             │
├────────────────────────────────────────┤
│ 151 para o Centro                      │
│ Rua Orlando Riani, 3804                │
│ x    x    x   x  |  ●     ○     ○      │
│ 05:40  …  12:00  | 14:10 16:20 22:10   │
│ ● a 5 pontos · visto há 40 s           │
├────────────────────────────────────────┤
│ 100 para o Centro                      │
│ Rua Orlando Riani, 3804                │
│ x    x    x   x  |  ○     ○  ○  ○      │
│ 06:10  …  12:30  | 14:40 17:00 … 22:30 │
│ ○ 14:40 só tabela, sem ônibus visto    │
├────────────────────────────────────────┤
│ 151 para o Filgueiras                  │
│ Av. Getúlio Vargas, 200                │
│ x    x    x  |  ●     ○    ○    ○      │
│ …  13:05     | 15:05 17:10  …  23:00   │
│ ● a 12 pontos · visto há 1 min         │
├────────────────────────────────────────┤
│ x passou   ● ônibus de verdade         │
│ ○ só tabela   | agora                  │
│ [ Atualizar ]            [ + Guardar ] │
│ dado das 13:58:20                      │
└────────────────────────────────────────┘
```

**Guardar um ônibus (linha, depois sentido pela régua, depois ponto no traçado)**

1. Toca em Guardar e digita "151" (H1).
2. **Sentido.** Aparecem duas réguas, uma por sentido, com a ponta de saída e os horários de saída de hoje (H2):
   - "Sai de Rua Orlando Riani (Filgueiras): 05:20, 07:10, 09:30, 11:40, 13:50, 16:00, 21:50."
   - "Sai de Av. Getúlio Vargas (Centro): 06:15, 08:20, 10:40, 12:45, 14:45, 16:50, 22:40."

   Ele reconhece o sentido por duas pistas juntas: de onde sai e o horário que ele já conhece ("o das sete e dez é o meu").
3. **Ponto.** O traçado daquele sentido no mapa, com os pontos. "Toque onde você embarca." O app prende no ponto mais próximo do toque e mostra o endereço para confirmar. Se ele estiver no ponto, um botão "é aqui onde estou" faz o mesmo sem mapa (H3).
4. A régua daquele ponto aparece já com os horários recalculados para ele. Confirma (H1).

**Elementos da página**

- cabeçalho com o dia (útil, sábado, domingo) e a hora
- por ônibus guardado: identidade (número, para onde, ponto) + régua do dia + frase da próxima passagem
- régua: marcas das passagens (passou, real, tabela), traço do agora, horas escritas das três que importam (próxima, seguinte, última)
- legenda fixa das marcas
- comuns (seção 0)

**Histórias**

| história | atende | por quê |
|---|---|---|
| H1 guardar | bem | |
| H2 sentido | mal | a pista do horário só serve a quem já decorou a tabela; sobra a ponta de saída |
| H3 ponto sem nome | bem | toque no traçado ou "é aqui" |
| H4 sem toque | bem | três ônibus por tela, todos respondidos |
| H5 confiar | mal | a diferença real x tabela mora numa bolinha de 10 px; a frase de baixo salva, mas não é "à primeira vista" |
| H6 onde está | mal | cabe numa linha pequena, some no meio dos horários |
| H7 custo de perder | muito bem | é o próprio desenho; vê-se o buraco de duas horas |
| H8 só o meu ponto | bem | a régua é do ponto |
| H9 sinal ruim | bem | a régua de tabela vale o dia todo sem rede; só as bolinhas cheias envelhecem |

**Risco principal.** A tela fica bonita e responde bem ao que é **menos** incerto (a tabela), e mal ao que dói (H5 e H6). Uma régua cheia de horários passa impressão de precisão justamente onde o inventário achou 1 ônibus de verdade em 6 horários.

---

### Conceito 3: "A linha viva"

**A ideia.** A tela mostra o **fato**, não a previsão: a linha desenhada como uma fila de pontos, o ônibus de verdade andando nela e o ponto dele marcado. A previsão em minutos vira coadjuvante, porque o inventário mostrou que a posição é confiável e a conta em cima dela não.

**Primeira tela** (em cima, ônibus de verdade; embaixo, só tabela)

```text
┌────────────────────────────────────────┐
│ 151 para o Centro                      │
├────────────────────────────────────────┤
│ Filgueiras                      Centro │
│ ○─○─○─▣─○─○─○─○─◉─○─○─○─○─○─○─ ··· ─○  │
│       ônibus    você                   │
│       912                              │
│ A 5 PONTOS DE VOCÊ                     │
│ visto há 40 s na R. Orlando Riani      │
│ previsão 14:08 (pode errar)            │
│ depois 16:20 · última 22:10 (tabela)   │
├────────────────────────────────────────┤
│ 100 para o Centro                      │
├────────────────────────────────────────┤
│ Filgueiras                      Centro │
│ ○─○─○─○─○─○─○─○─◉─○─○─○─○─○─○─ ··· ─○  │
│                 você                   │
│ NENHUM ÔNIBUS NA RUA AGORA             │
│ tabela: 14:40 · depois 17:00           │
│ última 22:30                           │
├────────────────────────────────────────┤
│ ‹ para o Centro | para Filgueiras ›    │
│ [ Atualizar ]            [ + Guardar ] │
│ dado das 13:58:20                      │
└────────────────────────────────────────┘
```

Cabem dois ônibus por tela. Os outros ficam ao lado: a barra "para o Centro | para Filgueiras" troca o par.

**Guardar um ônibus (linha, depois sentido tocando na ponta, depois ponto andando na fila)**

1. Toca em Guardar e digita "151" (H1).
2. **Sentido.** A linha aparece desenhada de ponta a ponta, com um endereço em cada ponta e os ônibus que estão na rua, cada um com uma seta. Pergunta: "Para que lado você vai?". Ele toca na ponta de **destino**. O app responde: "Você vai para o Centro. O ônibus sai de Rua Orlando Riani e termina em Av. Getúlio Vargas." (H2).
3. **Ponto.** A fila vira uma lista vertical, na ordem em que o ônibus passa, do começo ao fim, com o endereço de cada ponto. O botão "onde estou" rola a lista até o ponto mais perto e o destaca. Ele toca no ponto (H3).
4. Confirma vendo a fila com o "você" no lugar (H1).

**Elementos da página**

- identidade do ônibus (número, para onde)
- fila de pontos com três marcas: ponto comum, o meu ponto, o ônibus de verdade (com o número do carro)
- nomes das duas pontas
- frase do fato: distância em pontos, idade do GPS, rua onde foi visto
- previsão com ressalva
- linha de tabela: próxima (quando não há ônibus), seguinte, última
- seletor de par (os ônibus que não cabem na tela)
- comuns (seção 0)

**Histórias**

| história | atende | por quê |
|---|---|---|
| H1 guardar | bem | |
| H2 sentido | bem | toca no destino; os ônibus desenhados com seta confirmam |
| H3 ponto sem nome | bem no ponto, mal longe dele | sem "onde estou", sobra ler 60 endereços em fila |
| H4 sem toque | mal | só dois por tela; o resto pede um toque |
| H5 confiar | muito bem | há um ônibus desenhado ou não há |
| H6 onde está | muito bem | é o desenho |
| H7 custo de perder | mal | vira uma linha de texto no rodapé de cada faixa |
| H8 só o meu ponto | bem | a fila é a da variante que passa no ponto |
| H9 sinal ruim | mal | um ônibus desenhado numa posição de 6 minutos atrás engana mais que um número velho; precisa apagar o desenho e dizer "última posição" |

**Risco principal.** Com 7 saídas por dia, a fila fica **vazia quase o dia todo**. O melhor desenho do app aparece poucos minutos por viagem; no resto do tempo a tela é uma fila de bolinhas e uma hora de tabela, gastando o dobro do espaço para dizer o mesmo que o conceito 1.

---

### Conceito 4: "Onde estou"

**A ideia.** O que se guarda não é um ônibus: é um **lugar** (o ponto de casa, o ponto da cidade) e as linhas que servem ali. A tela abre no lugar onde ele está e responde "o que passa daqui, e para onde", juntando 151 e 100 numa resposta só.

**Primeira tela** (o 151 tem ônibus de verdade; o 100 é só tabela)

```text
┌────────────────────────────────────────┐
│ VOCÊ ESTÁ A 30 m DE                    │
│ Rua Orlando Riani, 3804                │
├────────────────────────────────────────┤
│ DAQUI PARA O CENTRO                    │
│                                        │
│ 151  A 5 PONTOS                        │
│      ônibus de verdade, há 40 s        │
│      previsão 14:08 (pode errar)       │
│                                        │
│ 100  14:40  SÓ TABELA                  │
│      nenhum ônibus visto               │
│                                        │
│ depois: 151 16:20 · 100 17:00          │
│ último de hoje: 100 22:30              │
├────────────────────────────────────────┤
│ OUTRO LUGAR SEU (a 6 km)               │
│ Av. Getúlio Vargas, 200                │
│ para Filgueiras: 151 a 12 pontos       │
│                  100 15:30 tabela      │
├────────────────────────────────────────┤
│ [ Atualizar ]      [ + Guardar lugar ] │
│ dado das 13:58:20                      │
└────────────────────────────────────────┘
```

Sem a localização do celular (negada, lenta, ou em casa, longe de qualquer ponto), a tela é a mesma com os lugares na ordem do último uso, e o cabeçalho troca para "Não sei onde você está. Seus lugares:". Dois lugares com duas linhas cada cabem na tela sem rolar: a localização melhora a ordem, não é condição para a resposta (H4).

**Guardar (ponto primeiro; o sentido não é perguntado)**

1. **Ponto.** Parado no ponto, toca em "Guardar lugar". O app mostra os pontos a até uns 100 m, com a distância: "a 20 m, Rua Orlando Riani 3804" e "a 35 m, do outro lado, Rua Orlando Riani 3811". Para desempatar os dois lados da rua, cada um diz o que passa nele e para onde (H3).
2. **Linha e sentido, juntos.** O app lista o que passa **naquele** ponto, e cada linha já vem com o destino, porque daquele lado da rua ela só vai para um lado (H2):
   - "151, daqui segue para o Centro (termina em Av. Getúlio Vargas). Faltam 31 pontos até o fim."
   - "100, daqui segue para o Centro (termina em Av. Getúlio Vargas)."
   - "700, daqui segue para Barbosa Lage."

   Ele marca 151 e 100. Ninguém perguntou "ida ou volta".
3. Confirma: "Lugar guardado: Rua Orlando Riani 3804, para o Centro, com 151 e 100." (H1).
4. **Longe do ponto** (em casa, cadastrando o ponto da cidade): o mesmo fluxo começa com um mapa; ele toca onde o ponto fica e o passo 1 segue igual, com os pontos perto do toque (H3).

No ponto final, onde o ônibus chega e sai pelo mesmo ponto (suposição "a"), o passo 2 mostra as duas viagens ("chega aqui e termina" e "sai daqui para o Centro") e ele escolhe a que sai.

**Elementos da página**

- cabeçalho de lugar: endereço do ponto + distância até ele (ou "não sei onde você está")
- bloco de destino: "daqui para X", que agrupa as linhas do lugar
- por linha do lugar: número + resposta nas duas formas (distância e idade do GPS / hora e "SÓ TABELA")
- linha "depois" e "último de hoje", do lugar inteiro, dizendo de que linha é cada horário
- lugares secundários, resumidos em uma linha por linha de ônibus
- comuns (seção 0), com "Guardar lugar" no lugar de "Guardar"

**Histórias**

| história | atende | por quê |
|---|---|---|
| H1 guardar | bem | guarda-se o lugar com as linhas; duas linhas num cadastro só |
| H2 sentido | muito bem | a pergunta some: o ponto já tem lado |
| H3 ponto sem nome | bem no ponto, mal longe dele | pelo mapa ele precisa acertar o lado da rua; a frase "para onde" ajuda a desempatar |
| H4 sem toque | bem | o lugar de agora inteiro, os outros resumidos |
| H5 confiar | bem | as duas formas ficam lado a lado, o que ensina a diferença |
| H6 onde está | bem | |
| H7 custo de perder | mal | "seguinte" e "última" são do lugar, não de cada linha; a história pede por ônibus |
| H8 só o meu ponto | muito bem | o ponto é a unidade do app |
| H9 sinal ruim | bem | sem rede e sem localização, cai na ordem do último uso |

De quebra, atende duas histórias "de depois" sem custo: H11 (um trajeto, várias linhas) e H13 (o que importa agora, primeiro).

**Risco principal.** Tudo se apoia na suposição "a" (um ponto, um sentido), que ninguém conferiu. Se as duas linhas param em postes diferentes da mesma calçada, ou se o ponto final misturar chegada e saída de um jeito que o dado não separa, "lugar" deixa de ser um ponto e passa a ser um punhado deles, e o cadastro mais simples dos quatro vira o mais confuso.

---

## 2. Dois problemas, vários jeitos

Estes jeitos são peças: qualquer um encaixa em qualquer conceito. O fluxo que desenhei em cada conceito usa um deles, mas a escolha é separada.

### 2.1 O sentido (H2; ida e volta têm o mesmo nome)

**S1. As duas pontas, por escrito.** O sentido é dito por onde a viagem começa e onde termina (H2).

> **151** · sai de Rua Orlando Riani, termina em Av. Getúlio Vargas
>
> **151** · sai de Av. Getúlio Vargas, termina em Rua Orlando Riani

Vem direto do dado (primeiro e último ponto da viagem). Fraqueza: são dois endereços de rua, e as duas opções têm as mesmas palavras em ordem trocada. Melhora muito com nome de bairro, que a base não tem (suposição "d").

**S2. O ponto decide.** Não se pergunta o sentido: escolhido o ponto, a linha só vai para um lado (H2, H3).

> Deste ponto, o **151** segue para o **Centro**. Faltam 31 pontos até o fim.

É o único jeito que elimina a pergunta em vez de respondê-la. Depende da suposição "a" e obriga o cadastro a começar pelo ponto.

**S3. O que vem depois do meu ponto.** Em vez das pontas, que podem estar longe e ser desconhecidas, as próximas ruas por onde o ônibus passa depois de ele subir (H2).

> **151** · depois daqui passa por: Av. Juiz de Fora → Av. Brasil → Av. Rio Branco
>
> **151** · depois daqui passa por: Rua Manoel Teixeira Salgado → ponto final (2 pontos)

Fala a língua de quem conhece o caminho, não a cidade. Precisa do ponto antes; a lista de ruas sai dos endereços dos pontos seguintes.

**S4. Desce ou sobe.** A palavra usada na descrição do problema (a linha que desce para a cidade e a que sobe) (H2).

> **151 descendo** · para o Centro
>
> **151 subindo** · para o Filgueiras

O app calcula: se o fim da viagem fica mais perto do Centro que o começo, é "para o Centro". É o rótulo mais curto, o que cabe na primeira tela. Falha em linha que cruza a cidade de bairro a bairro ou que é circular; nelas cai no S1.

**S5. A prova viva.** Junto de qualquer rótulo, o que está acontecendo agora naquele sentido (H2, H6).

> Neste sentido há um ônibus agora: carro 912, na Rua Orlando Riani, **afastando-se de você**.

Não serve sozinho (quase nunca há ônibus na rua), mas tira a dúvida na hora em que há.

**S6. O nome dele** (H12, de depois). Depois de escolher por qualquer jeito acima, ele batiza: "descendo", "volta pra casa". Não resolve a escolha; resolve a leitura diária.

**Como nomear as pontas** (vale para S1, S2 e S4): a base dá rua, não bairro. Três saídas: usar a rua do primeiro e do último ponto (sai do dado, feio); uma tabelinha feita à mão para as linhas de exemplo (bonito, não escala); perguntar o bairro a um serviço de mapas pela coordenada (escala, cria dependência de fora). É escolha do dono (seção 5).

### 2.2 A confiança (H5, H6; real x tabela, idade do GPS)

**C1. Duas formas, não duas cores.** O ônibus de verdade é dito em **distância**; a tabela, em **hora**. Nunca se cruzam (H5, H6).

> **A 5 PONTOS** · ônibus de verdade · visto há 40 s
>
> **14:10** · SÓ TABELA · nenhum ônibus visto nesta viagem

Funciona no sol, em tela rachada e para daltônico, porque não depende de verde e cinza. São frases de tipo diferente: não dá para confundir.

**C2. A idade do GPS em três degraus.** A idade não é um número solto: muda o que a tela afirma (H6, H9).

> visto **agora** (há 40 s): "A 5 PONTOS"
>
> visto **há 3 min**: "estava a 5 pontos às 13:55"
>
> **sumiu** há 8 min: "ônibus 912 sumiu às 13:50, a 7 pontos. Tabela: 14:10"

Os limites entre os degraus são a decidir (a base diz atualizar a cada 20 s). O verbo passa do presente para o passado quando o dado envelhece: é o que impede "informação velha passando por nova".

**C3. A previsão como faixa, com instrução.** Como a previsão errou dos dois lados (5 min adiantada num caso; escorregando 15 min em outro), ela não aparece como um minuto exato (H5).

> previsão: **entre 14:03 e 14:13**. Esteja no ponto às **14:03**.

Diz a única coisa em que dá para agir: a hora mais cedo. A largura da faixa hoje seria chute (quatro ônibus medidos, num sábado à noite); precisa de mais medida antes de prometer.

**C4. Sem previsão: só o fato e a tabela.** A versão dura: o app nunca calcula nem repete minuto de chegada (H5, H6).

> **A 5 PONTOS**, visto há 40 s. A tabela marca 14:10 neste ponto.

Honesto e simples. Custo: ele tem de converter "5 pontos" em tempo de cabeça, o que só sabe fazer na linha que conhece. Nas linhas dele, provavelmente sabe.

**C5. "Só tabela" tem dois sentidos.** "Só tabela" às 11 da manhã para o ônibus das 14:10 é normal: a viagem nem começou. "Só tabela" às 14:05 é um alarme (H5, H7).

> **14:10** · só tabela · a viagem ainda não saiu do ponto inicial (sai 13:50)
>
> **14:10** · só tabela · **já devia estar na rua desde 13:50 e nenhum ônibus foi visto**

Separa o horário futuro do horário fantasma, que é a dor 3 na forma mais cara. Depende de saber a hora de saída da viagem no ponto inicial (vem de `timetable`).

**C6. Parado** (H10, de depois). Se a posição não muda em leituras seguidas, a tela diz, em vez de escorregar a previsão calada, como aconteceu com o 107.

> ônibus 062 **parado há 6 min** a 4 pontos de você

Precisa de memória entre uma leitura e outra; por isso ficou para depois nas histórias. Entra aqui porque muda o desenho do bloco de resposta.

---

## 3. Os quatro estados de cada primeira tela

Regra de PWA para todos (`instalar-no-celular.md`): o esqueleto abre sem rede; o dado é "rede primeiro, com prazo; se falhar, o último guardado". Por isso "carregando" quase nunca é tela em branco: é o último dado, com a hora dele, enquanto o novo chega. Os quatro estados atendem a H9; o vazio atende a H1.

### Conceito 1: "Uma resposta só"

| estado | o que aparece |
|---|---|
| carregando | Primeira vez: número e ponto do destaque já escritos (estão guardados no aparelho), o bloco da resposta em barras cinzas, as linhas de baixo em barras. Das outras vezes: o último dado, com "atualizando… dado das 13:52". |
| vazio | Uma frase e um botão no centro: "Nenhum ônibus guardado. Guarde o primeiro: leva um minuto, e é melhor fazer estando no ponto." **[ Guardar meu primeiro ônibus ]** |
| erro | O bloco da resposta vira: "Não consegui buscar o 151 agora. A base da cidade não respondeu." **[ Tentar de novo ]**. A linha "se perder" continua, com a tabela guardada: "tabela guardada hoje às 07:10". |
| sem rede | Faixa no topo: "Sem rede. Mostrando o que eu sabia às 13:52." O bloco passa para o passado: "ESTAVA A 5 PONTOS às 13:52". Depois de alguns minutos sem rede, o bloco cai para a tabela: "14:10, só tabela (sem rede, não sei do ônibus)". |

### Conceito 2: "O dia inteiro"

| estado | o que aparece |
|---|---|
| carregando | As réguas desenhadas com a tabela guardada (todas as marcas vazias ○) e a frase de baixo em barra cinza: a tabela aparece na hora, o ônibus de verdade chega depois. |
| vazio | Uma régua de exemplo, apagada, com a legenda, e: "Aqui fica o dia de cada ônibus seu. Nenhum guardado ainda." **[ Guardar meu primeiro ônibus ]** |
| erro | Réguas com a tabela guardada; no lugar da frase: "Não consegui ver se há ônibus na rua. O servidor do app falhou." **[ Tentar de novo ]**. Nenhuma marca cheia ● é mostrada. |
| sem rede | Faixa: "Sem rede. Horários da tabela guardada hoje às 07:10; não sei dos ônibus de verdade." As marcas cheias viram vazias. A régua continua útil o dia todo. |

### Conceito 3: "A linha viva"

| estado | o que aparece |
|---|---|
| carregando | A fila de pontos com o "você" já no lugar (é dado guardado) e sem ônibus; embaixo: "procurando ônibus na rua…". Nunca desenha o ônibus da leitura anterior como se fosse de agora. |
| vazio | Uma fila de exemplo, apagada: "Aqui você vê o seu ônibus chegando, ponto a ponto. Nenhum guardado ainda." **[ Guardar meu primeiro ônibus ]** |
| erro | Fila sem ônibus e: "Não sei se há ônibus na rua: a base da cidade não respondeu. Tabela guardada: 14:10." **[ Tentar de novo ]**. O texto tem de separar "não há ônibus" de "não sei". |
| sem rede | Faixa: "Sem rede desde 13:52." O ônibus sai da fila; no lugar dele fica uma marca vazada com "estava aqui às 13:52". Embaixo, a tabela guardada. |

### Conceito 4: "Onde estou"

| estado | o que aparece |
|---|---|
| carregando | Dois carregamentos independentes: o lugar ("procurando onde você está…", com os lugares já listados na ordem do último uso) e os ônibus (barras cinzas por linha). A resposta não espera a localização. |
| vazio | "Nenhum lugar guardado. Vá até o seu ponto e toque em guardar: eu acho o ponto e mostro o que passa nele." **[ Guardar o lugar onde estou ]** e, menor, **[ Marcar no mapa ]**. Se a localização estiver negada, só o mapa, com uma linha explicando. |
| erro | Por lugar, não na tela toda: "Não consegui buscar os ônibus deste ponto. A base da cidade não respondeu." **[ Tentar de novo ]**. Erro de localização é outro, e mais leve: "Não achei onde você está. Seus lugares, na ordem do último uso:". |
| sem rede | Faixa: "Sem rede. Mostrando o que eu sabia às 13:52." A localização do celular funciona sem rede, então os lugares ainda podem vir na ordem certa. Linhas no passado: "151 estava a 5 pontos às 13:52"; depois de alguns minutos, cai para a tabela guardada. |

---

## 4. Recomendação

Recomendo o **conceito 4, "Onde estou"**, como esqueleto, com três peças dos outros. O motivo principal é que ele é o único que **dissolve** os dois problemas duros do dado em vez de contorná-los: começando pelo ponto, o sentido deixa de ser uma pergunta (S2), e o ponto sem nome é achado pelo lugar onde ele está, que é exatamente o que o usuário sabe (H2, H3). De quebra junta 151 e 100, que no Filgueiras são alternativas uma da outra (H11), e não depende da localização para responder, só para ordenar (H4). As peças que eu levaria: a gramática de confiança do conceito 1 (C1, distância para o real e hora para a tabela, mais C2 e C5) (H5, H6); a régua do conceito 2 dentro da gaveta de detalhe, para consertar a H7, que é o ponto fraco do 4; e a fila do conceito 3 na mesma gaveta, só quando houver ônibus de verdade (H6). A condição: conferir na fonte as suposições "a" e "b" **antes** de preencher a folha de desenho de tela; se a "a" cair, a minha recomendação muda para o conceito 1, com o sentido por S4 + S1. Isto é o meu juízo, não uma decisão: a escolha é do dono.

## 5. Escolhas que são do dono

1. **O esqueleto:** qual dos quatro conceitos organiza a primeira tela (um ônibus em destaque, a régua do dia, a fila com o ônibus, ou o lugar onde ele está).
2. **O nome das pontas do sentido:** a rua que vem do dado, uma tabelinha de bairros feita à mão para as linhas de exemplo, ou um serviço de mapas de fora; e se o rótulo curto é "para o Centro" ou "descendo".
3. **A localização do celular:** o app pode pedir (guardar o ponto estando nele, ordenar pelo lugar) ou tudo se faz por mapa e lista, sem pedir permissão nenhuma.
4. **A previsão em minutos:** aparece com ressalva, aparece como faixa com a hora mais cedo (C3), ou não aparece e ficam só a distância em pontos e a hora da tabela (C4).
