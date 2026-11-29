[← índice da frente](../README.md)

# 4.2 "De X para Y, sem baldeação": dá para responder, e a que custo (conferido na API em 28/11/2026, das 21h24 às 21h28)

Base: `https://mobilibus.com/api/`, projeto 916, sem login, `User-Agent: Mozilla/5.0`, pausa de 1 s entre chamadas. Foram feitas **178 chamadas** (79 na primeira rodada, dentro do limite de ~80, e 99 na segunda, autorizada pelo regente para fechar o caso 2; a segunda foi das 21:31 às 21:34), num sábado à noite. Reaproveitei do cache da conferência anterior as listas de pontos de 7 viagens da 151 e da 100 (8785783, 8785782, 8785532, 8785533, 8785534, 8785530, 8785531). Os scripts e as respostas gravadas ficaram fora do projeto (um arquivo por chamada, com a URL e a hora).

Legenda: **provado** = vi na resposta, com o exemplo e a hora. **hipótese** = leitura provável que não fechei.

## Resumo

1. **Funciona, provado no caso 1.** `departures(X)` mais a lista de pontos de cada viagem (`trip-details`) respondem "quais linhas passam em X e chegam a Y depois". Filgueiras → Centro: 4 linhas (103, 105, 151, 100), 6 viagens.
2. **Caso 2 fechado, no lado certo da Rio Branco** (ponto 28324825, 102 viagens, 94 linhas): **7 linhas chegam à rodoviária** (620, 622, 626, 640, 646, 647, 766), **1 delas com ônibus de verdade agora** (766). O primeiro ponto escolhido estava do lado errado da rua (0 de 75 viagens chegam lá).
3. **Custo:** primeira vez sem cache, 7 chamadas no caso 1 e ~83 a 103 no ponto movimentado da Rio Branco (82 a 102 viagens; medido: 99 chamadas para o lado certo). Com as listas guardadas, **1 chamada** nos dois.
4. **"Lugar" é grupo de pontos, e na avenida são dois lados** com conjuntos de viagens que não se tocam (0 viagens em comum).
5. **O raio decide a resposta:** a 150 m, a 151 e a 100 (as do exemplo) **somem** do Filgueiras → Centro; a 300 m entram.
6. **Recomendação:** o cálculo mora num servidor intermediário com cache.

## 1. Funciona? Prova por caso

### Caso 1. Filgueiras → Centro

- Origem X: ponto 28325262, "Rua Orlando Riani 336-584", Filgueiras.
- Destino Y: lat -21.75901604, lng -43.34794617 (primeiro ponto da 713, Av. Getúlio Vargas 642, dado no pedido). Raio de 300 m.
- `departures` do ponto às **21:24:24**: **6 viagens, 4 linhas**. Para cada viagem, medi a menor distância a Y entre os pontos que vêm **depois** de X na lista da viagem (`trip-details`, chamadas de 21:24:48 a 21:24:54, mais cache).

| linha | nome | viagem | X na viagem | melhor ponto depois de X (distância a Y) | serve? | carro de verdade agora? | próxima passagem em X |
|---|---|---|---|---|---|---|---|
| 105 | Centro / Filgueiras | 8785502 "CENTRO/FILGUEIRAS" | 10º de 57 | 57º, Av. Getúlio Vargas 501-555: **137 m** | sim | não (tabela) | **21:25:07** hoje |
| 105 | Centro / Filgueiras | 8785500 "BANDEIRANTES (ida)" | 9º de 67 | 67º, mesmo ponto: **137 m** | sim | não | 04:14:39 amanhã (nada mais hoje) |
| 103 | Centro / Filgueiras | 8785485 | 7º de 53 | 53º, mesmo ponto: **137 m** | sim | não | **21:44:35** hoje |
| 151 | Filgueiras | 8785783 | 10º de 50 | 43º, Av. Barão do Rio Branco 2004-2006: **270 m** | sim | não | **21:53:32** hoje (última de hoje) |
| 100 | Centro / Filgueiras | 8785534 "RESIDENCIAL SÃO LUIZ E HOSP DR JOÃO PENIDO" | 3º de 76 | 69º, Rio Branco 2004-2006: **270 m** | sim | não | 05:31:26 amanhã |
| 100 | Centro / Filgueiras | 8785533 "RESIDENCIAL SÃO LUIZ" | 2º de 60 | 52º, Rio Branco 2004-2006: **270 m** | sim | não | 07:41:16 amanhã |

**Provado** (cálculo sobre a resposta de 21:24; a posição de X na viagem confere com o `stopSequence` da resposta, que é índice + 1).

- **A 151 e a 100 aparecem?** Sim, as duas, **mas só a 270 m do ponto de referência**: elas atravessam o Centro pela Av. Barão do Rio Branco e não passam na Getúlio Vargas. A 103 e a 105 terminam na Getúlio Vargas, a 137 m. **Provado.**
- **Aparecem outras, fora as duas do exemplo?** Sim: **103 e 105** (a 105 com duas variantes). **Provado.** Outras (104, 106, 109...) não passam nesse ponto: a resposta só trouxe 6 viagens.
- **Carro de verdade agora:** nenhuma das 6 viagens tinha `vehicleId` às 21:24. **Provado.**
- **Variante que sumiu:** às 20:29 (conferência anterior) o mesmo ponto devolvia uma terceira variante da 100 (8785532, saída 21:21:47). Às 21:24 ela **não vem mais**, nem com saída de amanhã. **Provado** que sumiu; o porquê (acabou o serviço de hoje e a de amanhã não é mostrada) é **hipótese**. A linha 100 continua aparecendo pelas outras variantes.

### Caso 2. Av. Rio Branco → Rodoviária

**Referências (e de onde saíram):**

- **Y, a rodoviária:** ponto 28323897, "Av. Brasil 410 - Mariano Procópio", lat -21.73820496, lng -43.37425613. É o **último** ponto da viagem 8785190 (640, sentido 1) e o **primeiro** da 8785191 (sentido 0); `trip-details` de 21:24:48 e 21:24:50. **Hipótese:** é o ponto do terminal da 640, não necessariamente a porta da rodoviária.
- **X, primeira escolha:** ponto 28324578, "Av. Barão do Rio Branco 2288-2334 - Centro", lat -21.76205254, lng -43.34960556, achado nos pontos já baixados na conferência anterior. Fica a 3,7 km de Y em linha reta.

**Medido em X (`departures` de 21:24:26):**

| pergunta | resposta | situação |
|---|---|---|
| Quantas linhas passam nesse ponto? | **82 viagens, 71 linhas** | provado |
| Quantas chegam à rodoviária? | **0 de 75 viagens analisadas.** Nenhuma tem ponto a menos de 500 m de Y depois de X | provado para as 75; **hipótese** para as 7 sem lista de pontos (viagens 8785317, 8785834, 8785138, 8785245, 8785638, 8785173, 8785328: linhas 522, 500, 528, 537, 126, 501, 511) |
| Quantas têm carro de verdade agora? | **15 viagens** (linhas 514, 520, 117, 130, 527, 122, 226, 124, 119, 133, 640, 135, 511, 132, 647) | provado |
| Dessas, quantas servem ao trajeto? | **0** | provado (a 511 é uma das 7 sem lista; as outras 14 foram medidas) |
| Chamadas para descobrir | **74** de descoberta neste ponto (1 `departures`, 1 `timetable` da 640, 72 `trip-details`); 4 listas vieram do cache | provado |

**Por que deu zero (descoberta):** X é de **um lado** da avenida, o de quem vai para Santa Luzia (sudeste). A 640 que chega à rodoviária (8785190) passa na Rio Branco pelo **outro lado**, nos pontos 28324822 (2679-2685), **28324825 (2017-2099)**, 28324839 (1997-1999), 28324595 (1191-1219) e 28324644 (967), nessa ordem. A 640 que passa em X (8785191) **começa na rodoviária** e vai embora: Y vem **antes** de X nela (1º ponto, contra o 10º de X). Provado.

**O lado certo, medido com 1 chamada a mais** (ponto 28324825, `departures` às **21:28:15**, a 247 m de X):

- **102 viagens, 94 linhas.** 0 viagens em comum com as de X; 71 linhas em comum; **23 linhas só deste lado** (201 a 203, 205 a 210, 311, 402 a 406, 409, 509, 513, 600, 601, 602, 620, 622). **Provado.**
- **23 viagens com carro de verdade agora** (linhas 601, 111, 299, 129, 500, 143, 104, 511, 203, 766, 130, 125, 239, 521, 132, 118, 140, 560, 526, 145, 137, 134, 599). **Provado.** Quantas chegam à rodoviária: **não sei**; só tenho a lista de pontos de 4 das 102 viagens.
- Das 4 que tenho, **só a 640 serve** (8785190: do 10º ao 21º e último ponto, 0 m de Y). Próxima passagem: 22:05:02 hoje, **tabela** (o carro da 640 que existe agora está na viagem do outro sentido). **Provado para a 640**, hipótese para as outras 98.

### Caso 2, fechado: lado certo, ponto 28324825

Segunda rodada (autorizada). `departures` refeito às **21:31:24**: 102 viagens, 94 linhas (igual à de 21:28:15). Baixei as **98 listas de pontos que faltavam** (21:31 a 21:34, sem erro): agora **as 102 viagens têm lista, sem amostragem**. Regra: viagem serve se, **depois** do ponto 28324825 na lista, houver ponto a até **300 m** de Y (-21.73820496, -43.37425613). **Provado.**

**Resultado: 9 viagens, 7 linhas servem.**

| linha | nome | viagem | X → ponto de chegada | distância a Y | carro de verdade agora? | próxima passagem em X |
|---|---|---|---|---|---|---|
| 640 | Rodoviaria/Via Dr. Romuado | 8785190 | 10º → 21º (último), Av. Brasil 410 | **0 m** | não (tabela) | 22:05:02 |
| 766 | Ponto Final na Rua Henrique Dias | 8785647 | 8º → 18º de 102, BR-267 11129-11321 (Poço Rico) | 96 m | **sim**: carro 257, GPS de 21:30:06, a **1 ponto** de X, passa às **21:32:56** | 21:32:56 |
| 766 | Cidade do Sol-Nova Benfica | 8785646 | 8º → 18º de 112 | 96 m | não | 23:54:11 |
| 766 | Ponto Final na Rua Ozório Campos | 8785648 | 8º → 18º de 34 | 96 m | não | 05:54:43 amanhã |
| 646 | Milho Branco / Rio Branco | 8785271 | 7º → 17º de 48 | 96 m | não | 23:06:27 |
| 647 | Milho Branco | 8785829 | 5º → 15º de 38 | 96 m | não | 22:06:48 |
| 620 | Francisco Bernardino / Fontes Vil... | 8785295 | 4º → 15º de 50 | 96 m | não | 06:20:10 amanhã |
| 622 | Jardim São João via Nic. Cap... | 8785791 | 5º → 15º de 22 | 292 m | não | 22:27:35 |
| 626 | JD Natal via Rio Branco | 8785298 | 7º → 18º de 42 | 292 m | não | 23:17:17 |

- **Quantas linhas chegam à rodoviária (300 m, depois de X): 7** (de 94 que passam no ponto). **Provado.**
- **Com ônibus de verdade agora: 1** (a 766, viagem 8785647; `positionAge` 78 s na resposta de 21:31:24). Das 18 viagens com carro neste ponto naquela hora, só 1 serve. **Provado.** Para a 640, o carro que existe agora está na viagem do outro sentido (ida, sai da rodoviária).
- **O raio muda a resposta:** 6 viagens ficam a **301 m** de Y (linhas 600, 601, 602, 611, 612, 636) e uma a 554 m (111). Com 350 m, as linhas sobem de 7 para **13**. Os 96 m e 292 m das sete vêm de pontos diferentes na região do terminal (BR-267 Poço Rico e Rua Bernardo Mascarenhas), então "chega à rodoviária" é uma região, não uma porta. O resultado a 300 m é frágil na borda: **decisão de produto**.
- **Nenhuma circular** nas 102 listas (primeiro e último ponto a ≤ 100 m). Provado para essas 102.
- Duas 640 e três 766: a variante é por viagem. Por `shortName`: 7 linhas.
- Das 4 listas que eu já tinha na primeira rodada, só a 640 servia; as outras 6 linhas vieram das 98 listas novas.

**Perto de Y, mas no sentido errado (provado, cálculo):** entre as 75 viagens de X, 646 e 766 passam a 198 m de Y, e 611, 612, 626, 636 e 647 a 327 m, mas todas **antes** de X ou longe depois dele (nenhuma está a menos de 500 m depois de X). Ver item 4.

## 2. O custo, em chamadas

| situação | caso 1 (Filgueiras, 6 viagens) | caso 2, lado X (82 viagens) | caso 2, lado certo (102 viagens) |
|---|---|---|---|
| Primeira vez, sem nada em cache | **1** `departures` + **6** `trip-details` = **7** (fiz 4: 3 listas estavam em cache) | **1 + 82 = 83** (fiz 1 + 71 e 4 vieram do cache; 7 ficaram sem baixar) | **1 + 102 = 103** (fiz 1 + 98 = 99; 4 listas vieram do cache) |
| Vezes seguintes, listas guardadas | **1** (`departures`) | **1** | **1** |

- Cada `trip-details` pesa ~8 KB (média de 75 respostas; 600 KB no total), com o traçado (`shape`), que o cálculo não usa.
- **Viagens distintas num ponto movimentado:** 82 (71 linhas) num lado da Rio Branco e 102 (94 linhas) no outro. No Filgueiras: 6 (4 linhas). **Provado.**
- **Amostragem (dita):** no lado X baixei 71 listas das 82: as 14 viagens com carro de verdade que ainda não estavam em cache, a 640 ida e **56 sorteadas** das restantes (sorteio fixo, `random.Random(7)`); mais 4 em cache. Ficaram 7 sem lista, ids acima. No lado certo (102 viagens) **não amostrei**: baixei as 102 listas.
- **Tempo:** as 70 chamadas da amostra levaram ~2 minutos (21:25:16 a 21:27:04), com 1 s de pausa. Na primeira abertura de um ponto movimentado, isso é inviável no aparelho.
- **Reaproveitamento (hipótese):** a lista de pontos de uma viagem não depende do usuário nem do ponto; outro ponto do mesmo lado da Rio Branco reaproveita boa parte das mesmas listas (vi 4 viagens do cache reaparecerem). Não sei quantas viagens existem na rede (263 linhas, 2 a 4 viagens cada seria 500 a 1000; **hipótese**).

## 3. O problema do "lugar"

**Pontos num raio de 150 m do ponto da Rio Branco** (entre os que conheço pelas 89 listas baixadas):

- Em torno de X (28324578): **1 ponto, o próprio X**. As 75 viagens com lista passam por ele; nenhuma usa outro ponto do trecho. Provado para as 75; outras linhas podem parar em pontos que não vi.
- Em torno de 28324825 (lado certo): **1 ponto conhecido, o próprio**.
- O ponto do **outro lado da rua não cai dentro de 150 m**: 28324825 fica a **247 m** de X; o 28324577 (2004-2006, lado de X) fica a **153 m** de 28324825 e a **397 m** de X. No mesmo trecho do Centro, os pontos de lados opostos ficam escalonados, e 150 m **não junta** os dois lados. (Distâncias provadas, cálculo sobre as coordenadas.)

O que isso implica para "de X para Y":

1. **O lado da rua é metade da resposta.** O mesmo desejo ("da Rio Branco para a rodoviária") dá **0 linhas** de um lado e uma lista longa do outro. Um app que usa só o ponto mais próximo erra metade das vezes.
2. **O lugar tem de ser um grupo de pontos dos dois lados**, e o app filtra pelo sentido: roda o cálculo para cada ponto do grupo e mostra só os que têm viagem que chega a Y, dizendo qual lado ("ponto 2017-2099, sentido Mariano Procópio"). Dá para descobrir sem perguntar à pessoa.
3. **Raio:** para pegar os dois lados na Rio Branco é preciso uns 400 m. Com pontos a ~300 m um do outro (mediana 302 m na 151, conferência anterior), isso traz 2 a 3 pontos por lado, e a pessoa pode ter de andar até lá: mostrar "ponto tal, a N m de você". Escolha de produto.
4. **Linhas diferentes param em pontos diferentes do mesmo trecho?** Dentro de um lado, nas 75 viagens vistas, não (todas em X). Entre os lados, sim (conjuntos disjuntos). Em outros trechos e nas expressas, hipótese aberta.

## 4. Armadilhas

| armadilha | situação | exemplo |
|---|---|---|
| **Sentido errado** (a viagem passa em Y antes de X) | **provado** | 640 (8785191): Y é o 1º ponto, X o 10º. Sem a regra "depois de X" ela entraria como se servisse. Também 646 (8785272) e 766 (8785649), a 198 m de Y antes de X |
| **Lado errado da rua** | **provado** | 0 de 75 viagens em X; 1 serve no outro lado (640, 8785190) |
| **Raio** | **provado** (medido) | Caso 1: a 150 m a 151 e a 100 **saem** (270 m), ficam 103 e 105 (137 m); a 300 m entram as quatro. Caso 2 (lado certo): 7 linhas a 300 m; 6 viagens (600, 601, 602, 611, 612, 636) ficam a 301 m e com 350 m são 13 linhas. Não há raio certo; é decisão de produto |
| **Variantes** | **provado** | A 100 tem 3 variantes na ida e uma sumiu; a 105 tem 2. Avaliar cada `tripId`, mas mostrar uma linha por `shortName` + `directionId` |
| **Linha circular** | **não vi nenhuma**: nas 191 listas, nenhuma tem primeiro e último ponto a ≤ 100 m. **Hipótese** de que existam nas outras ~170 linhas; numa circular, "depois de X" pode incluir Y no fim de uma volta longa |
| **Destino que é um prédio** | **provado como problema** | A rodoviária não tem nome de ponto; usei o 1º ponto da 640 (Av. Brasil 410). Linhas passam a 198 m e 327 m dele. O destino tem de vir de **uma coordenada** (a do prédio ou escolhida no mapa), não de um nome |
| **Viagem sem saída hoje** | **provado** | 105 "BANDEIRANTES (ida)" só tem 04:14:39 de amanhã. Para "tem ônibus agora" olhar `vehicleId`; para a próxima passagem, ordenar por hora |
| **"Tem carro" é por viagem** | **provado** | 15 das 82 viagens em X; uma linha pode ter carro na ida e não na volta (640: carro na ida, tabela na volta) |
| **Ponto repetido numa viagem** | hipótese | Em todas as listas, X apareceu em uma posição só; não testei viagens que passam duas vezes no mesmo ponto |

## 5. Recomendação técnica: onde o cálculo mora

**Num servidor intermediário com cache das listas de pontos; o aparelho pede e mostra.** Motivos:

1. **O custo da primeira vez é alto** (83 a 103 chamadas e ~2 minutos num ponto movimentado, caso 2), e a lista de pontos de uma viagem é a mesma para todos. No aparelho cada pessoa pagaria de novo; no servidor, uma vez para todos. (Custo provado; que a lista não muda é hipótese, como já na conferência anterior.)
2. **A base não tem CORS** (do inventário; não retestei): um app web já precisaria de um intermediário para chamar `departures`.
3. **Índice no servidor:** com "viagem → pontos em ordem" guardado, "de X a Y" vira **1 chamada ao vivo** (`departures` de X, ou dos pontos do grupo de X) mais um cruzamento em memória. Aquecer a rede inteira de uma vez é **hipótese** não testada (centenas de chamadas); o caso 2 dá a ordem de grandeza.
4. **Respeito à base:** no máximo 1 `departures` por ponto a cada ~20 s (o GPS só se renova a cada 20 a 40 s, conferência anterior), e pausa entre as chamadas de aquecimento.
5. **No aparelho:** os trajetos guardados (X, Y, apelido), o grupo de pontos dos dois lados e a escolha do sentido. A história 16 e a 17 viram uma chamada ao servidor com X e Y; a 17 só não guarda.

Sem servidor, o aparelho faz o caso 1 (7 chamadas na primeira vez, 1 depois), mas **não** o caso 2.

## 6. O que não deu para saber

1. **Quantas viagens existem na rede inteira**, logo o tamanho do cache e o tempo de aquecimento. Os dois lados da Rio Branco somam 184 viagens, 165 listas baixadas (7 do lado X sem lista).
2. **As 7 viagens do lado X sem lista de pontos** (522, 500, 528, 537, 126, 501, 511). Com 0 em 75, é improvável que mudem o resultado (hipótese), e de qualquer modo X é o lado errado para a rodoviária.
3. **O ponto da porta da rodoviária.** Usei o terminal da 640 (Av. Brasil 410). As linhas 620, 646, 647 e 766 chegam a 96 m e a 622 e 626 a 292 m por pontos em outras ruas; qual é "a rodoviária" para o passageiro não sei.
4. **Pontos a 150 m que não conheço:** só vi pontos de viagens baixadas.
5. **Dia útil e outros horários.** Tudo foi num sábado, das 21h24 às 21h34, com poucos carros. Em dia útil de pico deve haver mais viagens e mais carros (hipótese).
6. **Por que a variante 8785532 da 100 sumiu** da resposta entre 20:29 e 21:24.
7. **Viagens que passam duas vezes no mesmo ponto** (laços) e o efeito sobre "depois de X".
8. **Se a base aceita uma carga de aquecimento** maior. Fiz 178 chamadas (99 delas seguidas em ~2,5 minutos), sem erro e sem lentidão visível; o limite real da base continua desconhecido.
9. **Quando a pessoa chega ao ponto a tempo da 766 real** (21:32:56, o carro a 1 ponto): o cálculo mostra a posição, mas não se há tempo de caminhar.
