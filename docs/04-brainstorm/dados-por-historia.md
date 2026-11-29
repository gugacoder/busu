[← índice da frente](../README.md)

# 4.1 De onde sai o dado de cada história (conferido na API em 28/11/2026, das 20h27 às 20h35)

Base: `https://mobilibus.com/api/`, projeto 916, sem login, `User-Agent: Mozilla/5.0`. Foram feitas **34 chamadas** (o limite era ~60), com pausa de 1 s ou mais entre elas. O dia da conferência foi um sábado. Os scripts e as respostas gravadas ficaram fora do projeto (um arquivo por chamada, com a URL e a hora).

Legenda: **provado** = vi na resposta, com o exemplo abaixo. **hipótese** = é a leitura mais provável do que vi, mas não fechei.

## 0. Duas correções ao que se sabia

1. **`routeId` não é o número da linha.** `timetable?project_id=916&route_id=151` devolve `[]` (20:27:25). O id certo vem de `routes` (20:27:34): `{'routeId': 942353, 'shortName': '151', 'longName': 'Filgueiras'}` e `{'routeId': 942275, 'shortName': '100', 'longName': 'Centro / Filgueiras'}`. O número que o passageiro conhece é `shortName`. **Provado.**
2. **O "passou" do rastreio de 19h07–19h32 estava adiantado em um ponto** (detalhe no item 4). Isso mexe nos números de erro da previsão que estão em `02-inventario.md`. Não editei aquele documento.

## 1. Tabela-resumo

| # | história | dado necessário | chamadas | como calcular | situação | armadilha |
|---|---|---|---|---|---|---|
| 1 | Guardar o meu ônibus | `routeId`, `directionId`, `stopId` e o rótulo do sentido, gravado na hora | nenhuma extra: sai das chamadas das histórias 2 e 3 | Guardar a trinca (`stopId`, `routeId`, `directionId`). O `tripId` não precisa ser guardado: `departures` já devolve só as variantes que passam no ponto (item 3) | **provado** | O `stopId` é de um sentido só (151: 50 pontos na ida, 52 na volta, só 2 em comum), então o ponto já diz o sentido; os 2 em comum mostram que guardar `directionId` ainda é necessário |
| 2 | Sentido legível | primeiro e último ponto de cada viagem | `routes` (1, cacheável) + `timetable` (1) + `trip-details` (1 por sentido; 1 por variante se quiser rotular cada uma) | Regra em 3 níveis sobre o `name` do ponto (item 1) | **provado** para as 7 viagens vistas; **hipótese** para as outras ~261 linhas | O nome é endereço, não bairro; em 12% dos pontos o bairro não sai por regra simples. "Ida/Volta" não serve de rótulo |
| 3 | Ponto mais próximo | lat/lng dos pontos de uma linha e sentido | `trip-details` (1 por variante do sentido). `stops` não funciona | Menor distância (haversine) entre o celular e os `stops` da viagem; unir as variantes do sentido | **provado** (cálculo sobre dados reais); `stops` **não descoberto** | Sem saber o sentido, o ponto do lado oposto da rua fica a 62 m contra 20 m do certo (simulação abaixo). Escolher o sentido antes de achar o ponto |
| 4 | Próxima passagem no meu ponto | próxima `time` da linha neste ponto | `departures` (1 por ponto) | Entre as `trips` da resposta, pegar a de `routeId` e `directionId` guardados; primeira `departures[]` com `nextDay: false` (ou a primeira de amanhã se não houver) | **provado** | A resposta traz todas as linhas do ponto (14 linhas num ponto, 9,8 KB) e ignora `route_id`: filtrar no app |
| 5 | Real ou tabela | presença de `vehicleId` na partida | mesma `departures` | Real = a partida tem `vehicleId`, `gpsTime`, `positionAge`, `stopSequence`, `bearing`, `delay`. Tabela = só `tripFeedId`, `time`, `nextDay`, `wa`, `extra` | **provado** | Só a primeira partida ainda não passada de uma viagem trazia carro (4 de 4 casos). Com 2 carros na mesma viagem eu não vi |
| 6 | Onde o ônibus está | pontos até mim e idade do GPS | mesma `departures` (não precisa de `vehicles`) | **Pontos até o carro chegar = `stopSequence` da viagem − `stopSequence` da partida real.** Idade = `positionAge` (s) | **provado** (6 leituras + geometria, item 4) | O `stopSequence` da partida real é o **próximo** ponto do carro, não o último que passou |
| 7 | Saída seguinte e última do dia | todas as passagens restantes de hoje neste ponto | mesma `departures` | Hoje = itens com `nextDay: false`; última de hoje = o último deles; primeira de amanhã = primeiro com `nextDay: true` | hoje: **provado** (151, 100); amanhã: **corte desconhecido**; depois da meia-noite: **não vi** | Amanhã vem cortado (2 ou 3 saídas, número que varia). A tabela offline por `int` erra na viagem da noite (item 5) |
| 8 | Só o que passa no meu ponto | filtro de variante | mesma `departures` | Nada a calcular: o filtro já vem feito | **provado** | Cada variante tem o seu `stopSequence` no mesmo ponto (3, 2 e 3 em três variantes da 100) |
| 9 | Sinal ruim | o que guardar | nenhuma ao vivo | Guardar a lista estática e a última resposta com a hora; recalcular a idade do GPS a partir do relógio | desenho; partes **provadas** (item 6) | Guardar `positionAge` e mostrá-lo depois como se fosse novo: ele só vale na hora em que foi lido |

## 2. Prova, item por item

### Item 1. Sentido (história 2)

`trip-details` das 7 viagens das duas linhas (20:28:01 a 20:28:10), primeiro e último ponto:

| linha | viagem (`tripId`) | `directionId` | nome da viagem | pontos | primeiro ponto | último ponto |
|---|---|---|---|---|---|---|
| 151 | 8785783 | 0 Ida | "151 - Filgueiras" | 50 | R. Manoel Teixeira Salgado 46-270 - **Filgueiras** | Cond. Residencial Passos - R. Belmiro Braga 320 - **Passos** |
| 151 | 8785782 | 1 Volta | "151 - Filgueiras" | 52 | Cond. ... Belmiro Braga 320 - **Passos** | R. Manoel Teixeira Salgado 46-270 - **Filgueiras** |
| 100 | 8785532 | 0 | "CENTRO / FILGUEIRAS" | 57 | R. Orlando Riani 3804-3886 - **Filgueiras** | Av Barao Do Rio Branco 5358 **Santa Luzia** Juiz de Fora - Minas Gerais |
| 100 | 8785533 | 0 | "RESIDENCIAL SÃO LUIZ" | 60 | R. Orlando Riani 3804-3886 - Filgueiras | Av Barão do Rio Branco 5694-6076 Juiz de Fora - MG (sem bairro) |
| 100 | 8785534 | 0 | "RESIDENCIAL SÃO LUIZ E HOSP DR JOÃO PENIDO" | 76 | R. Orlando Riani 3804-3886 - Filgueiras | Av Barao Do Rio Branco 5358 Santa Luzia |
| 100 | 8785530 | 1 | "CENTRO / FILGUEIRAS" | 66 | Av Barao Do Rio Branco 5358 Santa Luzia | R. Orlando Riani 3804-3886 - Filgueiras |
| 100 | 8785531 | 1 | "RESIDENCIAL SÃO LUIZ" | 64 | Av Barão do Rio Branco 5694-6076 (sem bairro) | R. Orlando Riani 3804-3886 - Filgueiras |

Leituras **provadas**:

- Nas duas linhas a "Ida" sai do Filgueiras e a "Volta" volta a ele. Isso é do dado dessas linhas; na 713 o inventário viu outra coisa. Não generalizar "Ida = sai do bairro".
- O nome da viagem não distingue o sentido: a 151 tem "151 - Filgueiras" nos dois; a 100 tem "CENTRO / FILGUEIRAS" nos dois.
- **A ponta da 100 não é o Centro, é Santa Luzia** (Av. Barão do Rio Branco, 5358 a 6076). A 151 termina em Passos (R. Belmiro Braga). O "Centro" do exemplo fica no meio do trajeto (4 pontos "Centro" nos 57 da 100). Um rótulo honesto é "Filgueiras → Santa Luzia" ou "Filgueiras → Passos", não "→ Centro". Se isso serve ao usuário, só o dono diz.
- O último ponto muda de uma variante da 100 para outra (5358 contra 5694-6076), mas é o mesmo lugar (mesma avenida, mesmo bairro): o rótulo por bairro junta as variantes; o por endereço as separaria.

**O nome do ponto é endereço de geocodificação, e o bairro só sai com segurança em parte.** Nos 425 pontos das 7 viagens, pela regra simples "o que vem entre ` - ` e ` Juiz de Fora`": 372 (88%) dão bairro; 10 trazem o bairro colado ao número ("5358 Santa Luzia Juiz de Fora"); 43 não têm bairro nenhum ("5694-6076 Juiz de Fora - MG"). A regra ingênua ainda dá bairro errado em alguns: `353` (de "MG-353"), `1219`, `6076`, `1693`, `1694`. Há também grafias diferentes para o mesmo logradouro: "Barao Do Rio Branco" e "Barão do Rio Branco".

**Regra proposta, em 3 níveis (testada nos 14 extremos acima: 14 de 14 deram rótulo útil):**

1. `\s-\s+([^-]+?)\s+Juiz de Fora`, aceitando só se o resultado não for número nem começar com `353` (Filgueiras, Passos).
2. Senão, o texto entre o número e "Juiz de Fora" (`5358 Santa Luzia Juiz de Fora` resulta "Santa Luzia").
3. Senão, o logradouro sem número ("Avenida Barão do Rio Branco").

Rótulo = bairro do primeiro + " → " + bairro do último; **gravar o texto na hora de guardar** (não recalcular a cada abertura). Se as duas pontas derem o mesmo texto, cair para o endereço com número. **Hipótese:** serve às outras linhas; só vi duas.

### Item 2. Ponto mais próximo (história 3)

**`stops` não funcionou com nenhuma variação.** 12 tentativas, todas com o mesmo erro (HTTP 500, `{'error': "Cannot read properties of undefined (reading 'x')"}`), entre 20:28:35 e 20:34:19:

`x`/`y`; `lat`/`lng`; `lat`/`lng`/`radius`; `ne`/`sw` ("lat,lng"); `bounds`; `minx`/`miny`/`maxx`/`maxy`; `sw[x]`/`sw[y]`/`ne[x]`/`ne[y]`; `sw`/`ne` em JSON `{"x":..,"y":..}`; `bbox`; `origin`/`max_distance`; `trip_id`. Mais `stops-nearby` (HTTP 404, página HTML). A mensagem fala de um objeto sem `x`, o que sugere um parâmetro estruturado que não descobri. **Não descoberto.**

**Só com `trip-details` dá certo, e é barato:**

- Cada `stops[]` traz `stopId`, `lat`, `lng`. Uma viagem tem de 50 a 76 pontos. Distância entre pontos consecutivos na 151 ida: mediana 302 m, mínima 38 m, máxima 1045 m.
- Cálculo: haversine do celular a cada ponto das viagens do sentido escolhido, ficando com o menor. Para a 100, unir os pontos das variantes do sentido (na ida, 50 pontos são comuns às três variantes; a variante 8785534 acrescenta 15 que as outras não têm).
- Simulação (cálculo local, sem chamada): o ponto 28327063 da volta da 151, deslocado 20 m. Resultado: 151 volta, ponto 28327063 a 20 m; 151 ida, ponto 28323258 a 62 m. **Armadilha:** na 151, 20 dos 50 pontos da ida têm um ponto da volta a até 40 m (mediana 45 m). Quem não sabe o sentido pode errar de lado da rua. Por isso a história 2 (sentido) vem antes da 3.
- Uma coordenada pode cair longe de qualquer ponto da linha: mostrar a distância ao candidato e deixar o passageiro confirmar (é o critério de aceite da história 3).

### Item 3. Variantes no ponto (histórias 4 e 8)

**`departures` por ponto já filtra as variantes que passam ali. Provado em 3 pontos:**

- 20:29:23, ponto 28325262 ("Rua Orlando Riani 336-584", na ida das três variantes da 100 e da 151): a 100 aparece com **três** viagens: 8785532 (`stopSequence` 3, hoje 21:21:47), 8785534 (`stopSequence` 3, amanhã 05:31:26) e 8785533 (`stopSequence` 2, amanhã 07:41:16, 09:46:16, 11:46:23). Cada variante com a sua posição no mesmo ponto.
- 20:33:21, ponto 28327063 ("MG-353 220", só na variante A da volta): a 100 aparece **só** com 8785530. A variante B (8785531), que **tem carro ao vivo agora** (261), não aparece, porque não passa ali.
- 20:33:22, ponto 28325413 ("Rua Diomar Monteiro 458-582", só na variante B da volta): a 100 aparece **só** com 8785531, com o carro 261.

Também **provado:** a resposta traz **todas as linhas do ponto** (14 linhas no 28327063), e o parâmetro `route_id` é ignorado (20:34:17, `route_id=942353`: voltaram 15 viagens de 14 linhas). O app tem de filtrar por `routeId` e `directionId`.

Resposta (trecho, ponto 28327063, 20:33:21):
```
{"stopName":"MG-353 220 - Grama ...","time":1795908801811,"tzOffset":-3,
 "trips":[{"tripId":8785782,"shortName":"151","directionId":1,"stopSequence":25,
  "departures":[{"tripFeedId":"1329653_S_6_1","time":"20:43:50","nextDay":false,"wa":false,"extra":false,
                 "positionAge":30,"vehicleId":"912","gpsTime":"20:32:51","bearing":354,"stopSequence":17,"delay":0},
                {"tripFeedId":"1329653_S_7_1","time":"23:19:44","nextDay":false,...}, ...
```
O campo `time` do topo é a hora do servidor em milissegundos (1795908801811 = 28/11/2026 20:33:21, horário de Brasília). **Provado** que é a hora da resposta.

### Item 4. Real ou tabela; onde está; `seq`, `stopSequence`, `delay`, `positionAge`

**Marca de ônibus real (provado):** a partida real tem `vehicleId`, `gpsTime`, `positionAge`, `bearing`, `stopSequence` e `delay`; a de tabela só tem `tripFeedId`, `time`, `nextDay`, `wa`, `extra`. Visto em 4 respostas (20:29, 20:33, 20:33, 20:34). Em nenhuma vi `wa` ou `extra` diferente de `false`: **significado desconhecido**.

**`seq` em `vehicles` = `stopSequence` da partida real = posição (base 1) do PRÓXIMO ponto do carro. Provado.** Acompanhei o carro 912 (151, volta, viagem 8785782) com 6 leituras de `vehicles` e calculei a distância do GPS aos pontos vizinhos. O `seq` sobe quando o carro acaba de passar o ponto anterior:

| chamada | `seq` | `percTravelled` | distância ao ponto seq−1 | distância ao ponto seq (o "próximo") |
|---|---|---|---|---|
| 20:30:32 | 15 | 24 | 195 m | 104 m |
| 20:30:57 | 16 | 25 | 174 m (o carro passou o 15 e se afasta) | 199 m |
| 20:31:21 | 16 | 26 | 256 m (afastando) | **54 m** (chegando) |
| 20:31:46 | 17 | 26 | **167 m (já passou o 16)** | 923 m |
| 20:32:10 | 17 | 26 | igual (mesmo fix de GPS) | |
| 20:32:35 | 17 | 29 | 532 m | 451 m |

O `seq` só vira 17 depois de o carro passar o ponto 16 (167 m adiante) e vale 16 enquanto ele ainda se aproxima dele (54 m). Reforço com o carro 261 (100, volta): `seq` 7, a 112 m do ponto 7 e ainda antes dele (posição programada 523 s na viagem, contra 564 s do ponto).

**`stopSequence` da viagem em `departures` = posição (base 1) do SEU ponto na lista `stops` da viagem. Provado:** o ponto 28325262 é o índice 9 (base 0) em 8785783 e a resposta traz `stopSequence: 10`; na 100 variante A, índice 2 e `stopSequence: 3`; na variante B, índice 1 e `stopSequence: 2`. Os dois `stopSequence` (o da viagem e o da partida real) estão na mesma base 1 e na mesma lista, então **a conta é uma subtração:**

> pontos até o carro chegar ao meu = `trip.stopSequence` − `partida.stopSequence`. Zero ou menos = o próximo ponto do carro já é o meu (ou já passou).

Exemplos (20:33): 151 no ponto 28327063: 25 − 17 = **8**. No ponto 28325413: 31 − 17 = 14. Carro 261 (100) no ponto 28325413: 32 − 10 = 22.

**Consequência para o que já foi medido (hipótese forte; não refiz a medida):** o rastreio de 19h07–19h32 deu "PASSOU" quando o `seq` do carro igualou o número do ponto-alvo. Pela regra acima, nesse instante o carro **ainda ia para** o ponto-alvo, não o tinha passado. O próprio log mostra: 103 "passou 19:12:16", mas a previsão naquele instante ainda era 19:14:57 (2 min 41 s depois); 109 "passou 19:14:32", previsão 19:15:07; 104 "passou 19:24:41", previsão 19:26:04. Lendo assim, a 103 chegou por volta de 19:15, uns 3 min antes da previsão inicial (19:17:50), e não 5; a 104 chegou por volta de 19:26, cerca de 1 min **depois** da previsão inicial (19:25:21), e não 1 min antes. Isso muda a frase "erra dos dois lados" do inventário: a 103 ainda adianta, mas menos; a 104 passa a atrasar. Não conferi se o `alvo` do log era base 1 ou base 0; se for base 0, o adiantamento é de dois pontos.

**`delay` em `vehicles`: segundos, positivo = atrasado. Consistente, não provado em detalhe.** Carro 912 (151 volta, `startTime` 20:05): às 20:28, `delay` 220, `percTravelled` 21, `seq` 13. Tempo decorrido da viagem até o GPS (20:27:11): 1331 s; menos 220 s = 1111 s, e o ponto 12 tem `int` 1108 (o carro estava a 106 m depois dele). O `delay` baixou nas leituras seguintes (224, 172, 176, 152, 152, 77), compatível com um carro recuperando atraso. O que **não** bate: **o `delay` da partida em `departures` veio 0 nos dois carros vistos** (912 e 261), com o `delay` de `vehicles` em 77 s e 487 s. Já o horário previsto da partida real vem **tabela + atraso**: 151 no ponto seq 25, tabela 20:05 + `int` 2284 s = 20:43:04, `time` 20:43:50 (+46 s); no ponto seq 31, tabela 20:48:58, `time` 20:49:44 (+46 s, o mesmo atraso nos dois pontos). Carro 261: tabela 20:50:57, `time` 21:01:11 (+614 s). Logo: **o `delay` de `departures` não serve; a previsão já embute o atraso; o atraso legível está em `vehicles.delay`.** (Hipótese: o `time` usa o atraso mais recente do carro, que teria caído para uns 46 s entre 20:32:35 e 20:32:51.)

**`positionAge`: segundos entre o `gpsTime` e a resposta. Provado:** `gpsTime` 20:32:51 com resposta às 20:33:21: `positionAge` 30. Carro 261: `gpsTime` 20:32:29, resposta às 20:33:23: `positionAge` 54. O GPS se renova a cada 20 a 40 s (as leituras de 20:31:46 e 20:32:10 vieram com o mesmo fix).

**Armadilha de fuso (provado):** em `trip-details`, `vehicles[].positionTime` vem como `"2026-11-28T20:27:11.000Z"`, mas a chamada foi às 20:28:02, hora local. O "Z" **mente**: é hora de Brasília. Já `vehicles` devolve `"20:29:45"`, sem data. `departures.time` (topo) é época em milissegundos.

Outro nome: o rumo é `heading` em `vehicles` e `bearing` em `departures`.

### Item 5. Saída seguinte, última do dia, `int` e `nextDay` (história 7)

**`departures` devolve todas as passagens que restam hoje, e só algumas de amanhã. Hoje provado; amanhã, não.**

- Hoje: 151 volta, ponto 28327063, às 20:33: duas saídas hoje (`tripFeedId` `…_S_6_1` e `…_S_7_1`). A tabela de sábado da 151 volta tem 7 saídas e `S_7` é a sétima e última (22:50); a de 17:15 já passou. A 100 ida: hoje só 21:21:47, e a tabela de sábado tem a última da ida às 21:20 (`S_8`).
- Amanhã (`nextDay: true`): vem só um pedaço. 151 ida: 3 saídas de amanhã (05:18:32, 08:03:32, 10:48:32), mas o domingo tem 7. 151 volta no ponto 28327063: 2 (06:53:04, 09:38:04). 103: 2; 105: 3. O corte **não é número fixo nem janela de horas igual: não descobri o critério.** Para a história 7 basta: a primeira de amanhã apareceu sempre; a segunda e a terceira nem sempre.
- Depois da última saída do dia, a lista da viagem só tem itens com `nextDay: true`. **Provado** (variante C da 100 às 20:29: só `05:31:26`, `nextDay: true`). É assim que se reconhece "acabou por hoje": não há nenhum item com `nextDay: false`.
- **Passagem depois da meia-noite: não vi.** O ponto seq 51 da 151 volta recebe a saída das 22:50 às 23:55:09, antes da meia-noite. Não sei se um horário de 00:10 sai como "00:10:xx" com `nextDay: true` ou como "24:10:xx". A `timetable` usa horas acima de 24 (`"arr": "24:25"` na 151 volta, saída 22:55 de dia útil). **Hipótese aberta: o app deve aceitar as duas formas.**

**O `int` dos pontos é segundos desde o início da viagem. Provado, com uma exceção grave.**

- Exato em: 151 ida, ponto 28325262: tabela de sábado 21:35 + `int` 1112 s = 21:53:32, e `departures` (20:29:23) deu `21:53:32`. 100 ida variante A, mesmo ponto: 21:20 + 107 = 21:21:47, igual ao valor de `departures`. 151 volta, ponto seq 51, **domingo** (chamada das 20:34:15): 06:15 + 5014 = 07:38:34 e 09:00 + 5014 = 10:23:34, os dois iguais ao que `departures` deu. O fim de cada viagem confere com a tabela: `int` final 4500 na 151 ida (05:00 → 06:15) e 5400 na volta (06:15 → 07:45).
- O `seq` de cada saída em `timetable` aponta para o `seq` de `trips[]`: a saída 05:35 de dia útil da 100 ida tem `seq 3` e `arr 06:50` (75 min = 4500 s = último `int` da viagem 8785534, a terceira variante da ida).
- **A exceção:** 151 volta de sábado, última saída (22:50, `tripFeedId …_S_7_1`). Em `departures` ela vem **antes** de saída + `int`: no ponto seq 25, 23:19:44 contra 22:50 + 2284 s = 23:28:04 (−8 min 20 s); no ponto seq 31, 23:24:26 contra 23:33:58 (−9 min 32 s); no ponto seq 51, 23:55:09 contra 00:13:34 (−18 min 25 s). A diferença cresce ao longo da viagem, então é outro perfil de tempo (viagem noturna mais rápida), não um deslocamento fixo. Todas as outras saídas conferidas (sábado 20:05, domingo 06:15 e 09:00, ida 21:35) batem exato. **Qual dos dois está certo (a tabela ou `departures`), não sei.** Consequência: saída + `int` é bom para a maioria e falha justamente na última do dia; usar `departures` sempre que houver rede.

### Item 6. Sinal ruim (história 9)

| o que | muda? | vale guardar? | observação |
|---|---|---|---|
| `routes` (id, número, nome) | quase nunca | sim | `routeId` ≠ número |
| `timetable` (saídas por sentido e tipo de dia, `trips`) | por temporada (hipótese; não vi validade na resposta) | sim, com a data em que foi lido | a base difere da PJF em 5 de 20 linhas (inventário) |
| `trip-details.stops` (id, lat/lng, `int`, nome) | quase nunca | sim, só dos sentidos e do ponto guardados | permite calcular a tabela do dia offline e achar o ponto mais próximo |
| `shape` (traçado) | nunca | só se for desenhar mapa; para as histórias essenciais não precisa | é a parte mais pesada de `trip-details` |
| rótulo do sentido e o ponto escolhido | só pelo usuário | sim | gravar o texto, não recalcular |
| `departures` (última resposta) | a cada 20 a 40 s | sim, **com a hora em que foi lida** (campo `time` do topo, em ms) | mostra "visto às HH:MM" |
| `vehicles`, `positionAge`, `delay`, lat/lng do carro | a cada leitura | **não vale** depois de poucos minutos | sem rede, não mostrar posição de carro como atual; a idade de um `gpsTime` guardado deve ser recalculada contra o relógio, não copiada |

Para a tela offline: tabela do dia calculada com a lista guardada (`dep` + `int` do ponto, escolhendo o serviço pelo array `days` do `timetable` e a variante pelo `seq`) **mais** a última `departures` com a hora dela. Marcar a calculada como "tabela", nunca como carro. Vale o aviso do item 5: a última saída de sábado à noite pode estar de 8 a 18 min diferente.

## 3. Número de chamadas

Para **dois ônibus guardados** (cada um é uma trinca ponto/linha/sentido):

| situação | chamadas | explicação |
|---|---|---|
| Abrir o app, dados estáticos em cache | **2** (`departures`, uma por ponto) | uma só se os dois ônibus forem do mesmo ponto: a 151 e a 100 dividem 36 pontos na ida e 38 na volta, e a resposta já traz as duas |
| A cada atualização ao vivo | **2** (ou 1) | as mesmas. O GPS só se renova a cada 20 a 40 s, então atualizar mais rápido que 20 s não traz dado novo |
| `vehicles` extra | **0 necessárias** | `departures` já traz a posição como `stopSequence`, `gpsTime`, `positionAge`. `vehicles` só serve para lat/lng, `percTravelled` e o `delay` legível (1 por viagem; a 100 tem até 3 variantes) |
| Abertura sem cache nenhum | uns 10 | 2 `timetable` + 2 a 6 `trip-details` (para a tabela offline e para checar o ponto) + 2 `departures` |
| Guardar um ônibus novo | 5 a 8 | `routes` (1; 263 linhas, cacheável por dia) + `timetable` (1) + `trip-details` (1 por sentido, para rotular; mais 1 por variante se rotular cada uma) + `departures` (1, para confirmar que a linha passa no ponto escolhido) |
| Renovar o estático | 2 `timetable` + 2 a 6 `trip-details` | no máximo uma vez por dia (hipótese; não sei a frequência real de mudança) |

Tamanho: uma resposta de `departures` tem de 1,6 a 9,9 KB (todas as linhas do ponto).

Lembrete do inventário: a base não tem CORS; um app web precisa de um intermediário para chamar `departures`. Não testei de novo.

## 4. O que não deu para saber

1. **Como `stops` funciona.** 12 tentativas, mesmo erro. Sem ele, o ponto mais próximo sai só de `trip-details`, o que já basta.
2. **Qual está certo na última saída da noite (151 volta de sábado, 22:50):** a tabela (saída + `int`) ou `departures` (até 18 min a menos). Só olhando o ônibus real ou a tabela da PJF.
3. **O corte de "amanhã" em `departures`.** Vi 2 e 3 saídas de amanhã, sem regra. A primeira de amanhã apareceu sempre.
4. **Horário depois da meia-noite em `departures`** ("00:10" com `nextDay`, ou "24:10").
5. **Dois carros na mesma viagem:** quem recebe `vehicleId` na partida (só vi um carro por viagem).
6. **O que são `wa`, `extra` e `tripFeedId`.** `wa` e `extra` sempre `false`; `tripFeedId` parece "feed_tipoDeDia_númeroDaSaída_sentido" (`S` sábado, `D` domingo; dia útil não vi), sem confirmação.
7. **Se o rótulo por bairro serve nas outras ~261 linhas.** Só vi 2 linhas e 14 extremos.
8. **Dia útil e feriado.** Tudo foi conferido num sábado à noite. `days` tem 7 posições, domingo primeiro (`[false,true,true,true,true,true,false]` = dias úteis); nenhum feriado visto.
9. **Se o `delay` de `departures` fica sempre 0.** Vi duas vezes, em dois carros.
10. **Virada de viagem na ponta:** não vi o `seq` do carro quando ele termina uma viagem e começa a outra.
11. **Limite de chamadas da base.** Fiz 34 sem problema; não tenho como saber o limite.
