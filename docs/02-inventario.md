[← índice da frente](README.md)

# 2. O inventário: o retrato do que existe (aceito pelo dono em 28/11)

## Conferido na fonte (28/11, 18h49)

- **Base Mobilibus/Bus2, projeto 916 "Juiz de Fora, MG".** Responde sem login em `https://mobilibus.com/api/` (a mesma em `https://cdn.bus2.studio/api/`). É o que alimenta o app Moov. Agência cadastrada: "ANSAL". Atualização de tempo real declarada: 20 s.
  - `projects` → lista de cidades (807); `project-details?project_id=916`
  - `routes?project_id=916` → 263 linhas (número, nome)
  - `timetable?project_id=916&route_id=…` → horários por **sentido** (Ida/Volta) e tipo de dia, mais as viagens (trips) de cada sentido com nome de destino
  - `trip-details?project_id=916&trip_id=…` → traçado, lista de pontos (id, endereço, lat/lng) e veículos
  - `vehicles?project_id=916&trip_id=…` → ônibus ao vivo (carro, hora do GPS, posição, % do trajeto)
  - `departures?project_id=916&stop_id=…` → próximas passagens num ponto, por linha e sentido; as que têm ônibus real trazem `vehicleId` e `gpsTime`, as outras são só tabela
- **O sentido existe no dado.** Linha 713: Ida com 3 viagens (Maracujá, Náutico, Ribeirão das Palmeiras), Volta com 2 (Feira Livre, Náutico); 62 pontos numa viagem.
- **Posição ao vivo existe.** De 80 viagens testadas (40 primeiras linhas), 33 tinham ônibus com GPS visto havia segundos ou poucos minutos.
- **Tabela e ônibus real vêm separados.** Num ponto da MG-353, de 6 horários da linha 103 só 1 tinha carro por trás.
- **Site da PJF** (`pjf.mg.gov.br/onibus/itinerario`): tabela oficial por linha, com itinerário de ida e de volta em texto. Na 713 bate com a base, menos duas saídas de dia útil do Náutico (04:50 e 05:35) que a base não tem.
- A base **não aceita chamada direta de página web** de outro site (sem cabeçalho CORS).

- **Tabela da PJF × base, 20 linhas de amostra (dias úteis, 28/11).** 15 idênticas; 5 com diferença: 100 (base tem 06:50 a mais), 113 (falta 06:10), 533 (dois horários deslocados 5–10 min), 732 (faltam 14:25 e 16:20), 745 (PJF 26 horários, base 10). Comparação grosseira, por conjunto de horários sem separar o sentido; a 745 precisa ser olhada à mão. Leitura: a base acompanha a tabela oficial na maioria, mas não em tudo.

- **Previsão × passagem real, 4 ônibus acompanhados (28/11, 19h07–19h32, leitura a cada 30 s).** O log do rastreio não foi publicado.
  - 109 (carro 086): previsto 19:15:33, passou ~19:14:30. Erro de ~1 min.
  - 104 (carro 057): previsto 19:25:21, passou ~19:24:40. Erro de ~1 min, com a previsão oscilando até 19:27 no meio.
  - 103 (carro 452): previsto 19:17:50, passou ~19:12:15. Chegou ~5 min **antes**: quem confiasse na previsão perdia o ônibus.
  - 107 (carro 062): previsto 19:17:33; o carro ficou parado no mesmo trecho das 19:20 às 19:32 e a previsão foi escorregando (19:19, 19:21, 19:25, 19:30, 19:33). Não passou na janela. É a dor 3 ao vivo: "já vem", e não vem.
  - Limite da medida: "passou" é deduzido de o carro alcançar o número do ponto; pode haver erro de um ponto.
  - Leitura: a posição do GPS é fresca (1 min de idade) e confiável; a previsão calculada em cima dela acerta em parte e falha dos dois lados (adianta e escorrega).

- **Quem é o Moov.** MOOV é a marca do sistema em JF (cartão, site `moovjf.com.br`, atendimento na Astransp). O app Moov é feito pela Mobilibus/Bus2 e a loja o descreve como o app do transporte de Curvelo e Juiz de Fora (atualizado em 10/11/2026, nota 4,6). Logo, a base que achei é a do app do próprio sistema, não um espelho de terceiros.
- **O que os apps dizem que fazem (texto das lojas, 28/11).** Moov: "Favoritar linhas, pontos de parada e deslocamentos planejados"; veículos em tempo real por rota; previsão nos pontos próximos. Cittamobi (atualizado em 4/11/2026, nota 4,7): "Favorite linhas e pontos… acesse com um toque"; "Linhas Selecionadas" no ponto.
- **Cittamobi na web** (`linhas.cittamobi.com.br`, linha 719): a página chama a linha de "719 NOVA ERA", operadora "Ansal Matriz", e lista um único "Sentido NOVA ERA" com 50 paradas, com os mesmos endereços de ponto da base Mobilibus. O sentido é nomeado pelo bairro, igual ao nome da linha.
- **A dor 2, vista na fonte.** No site do Cittamobi a linha 719 tem duas páginas, uma por sentido, e as duas se chamam exatamente "719 NOVA ERA" (endereços terminados em `f9db618f4d61` e `6252ed2741d1`). Nada no nome diz qual desce e qual sobe. Na base Mobilibus o mesmo dado traz "Ida"/"Volta" e o destino de cada viagem.
- **Termos de uso da Bus2** (`bus2.me/tos`): tratam do Editor GIS, da conta e da marca. Não dizem nada sobre uso da API por terceiros, nem permitindo nem proibindo.

**Uma contradição que o retrato ainda não resolve.** As lojas dizem que Moov e Cittamobi têm favoritos de linha e de ponto. A dor 1 diz que nada fica guardado. Ou o usuário não usa esses favoritos, ou eles existem e não servem (por exemplo: o favorito é a linha sem o sentido, ou o ponto com todas as linhas misturadas). Não consigo abrir os apps daqui: são de celular. Só quem usa os apps pode dizer.

## As linhas de exemplo (conferido na fonte, 28/11, 19h45)

O caso de exemplo usa as linhas **151 e 100** e os lugares **Barbosa Lage, Rodoviária e São Mateus**.

| linha | nome | saídas em dia útil (ida / volta) | nome das viagens na ida | na volta |
|---|---|---|---|---|
| 151 | Filgueiras | 7 / 7 | "151 - Filgueiras" | "151 - Filgueiras" |
| 100 | Centro / Filgueiras | 8 / 8 | "Centro / Filgueiras", "Residencial São Luiz", "Res. São Luiz e Hosp. Dr. João Penido" | "Centro / Filgueiras", "Residencial São Luiz" |
| 700 | Barbosa Lage | 16 / 15 | "Barbosa Lage", "Conjunto Santa Amélia", "Ponto final na Av. Antônio Weitzel, 870" | "Barbosa Lage" |
| 703 | Barbosa Lage | 12 / 12 | "Conjunto Santa Amélia" | "Conjunto Santa Amélia", "703-B.Lage-Conj. Santa Amélia" |
| 640 | Rodoviária / Via Dr. Romualdo | 13 / 13 | "Rodoviária - Av. Presidente João Goulart" | idem |
| 524 | São Mateus | 28 / 26 | "São Mateus" | "São Mateus", "524 - São Mateus Adaptado" |

- **Correção ao que escrevi antes: o sentido não vem com nome de destino.** Em todas as linhas de exemplo, a viagem de ida e a de volta têm o **mesmo nome** (o do bairro). A base só distingue pelo rótulo "Ida"/"Volta" e pela lista de pontos (de onde sai, onde termina). "Ida" não diz nada a quem está no ponto. Ou seja: a dor 2 nasce no próprio dado, e os apps só repetem o que recebem. Na 713 eu tinha visto nomes diferentes e generalizei errado.
- **São linhas de pouca saída.** A 151 tem 7 por sentido por dia; a 100 tem 8. O intervalo entre um ônibus e o seguinte passa de 2 horas. Perder um, ou esperar um que não vem, custa caro: isso pesa a dor 3.
- **A 151 e a 100 têm o mesmo ponto final** no Filgueiras (Rua Orlando Riani / Manoel Teixeira Salgado) e descem ao Centro por caminhos próximos. Para quem está no Filgueiras, são alternativas uma da outra.
- **Há variantes dentro do mesmo sentido** (a 100 tem três viagens de ida, com 57, 60 e 76 pontos): o mesmo número pode ou não passar num dado ponto conforme o horário.
- **GPS:** às 19h45 de sábado havia um carro ao vivo na 151 (912) e um na 100 (261), ambos no sentido ida.
- **Tabela:** a 151 bate com a PJF (14 saídas em dia útil). A 100 tem na base uma saída a mais (06:50).
- **Os pontos não têm nome, só endereço** ("Rua Orlando Riani 3804-3886"). Não dá para achar "Rodoviária" ou "Barbosa Lage" pelo nome do ponto.

Não sei ainda: se Barbosa Lage, Rodoviária e São Mateus entram no exemplo como linhas (700/703, 640, 524) ou como lugares aonde se vai com outras linhas; e quais são os pontos de embarque.

## Só lido, não conferido

- Cittamobi é o app indicado pela prefeitura; os dados vêm do Consórcio Via JF. Segundo a própria Cittamobi, sem GPS ele mostra estimativa.
- Lei municipal de abril/2025 obriga a publicar horário e posição em tempo real.
- Já existiram InfoTrans JF (2015), NoPonto, Busão JF (UFJF) e HBus (só tabela, offline).
- Não achei feed GTFS público de JF nem API documentada do Cittamobi.

## O que falta para o retrato fechar

1. ~~O app Moov~~ Visto por fora (loja e site): diz ter favoritos e tempo real. Por dentro não vi: é app de celular.
2. ~~Cittamobi por dentro~~ Visto por fora (loja e página web da linha). **Google Maps:** não confirmei de onde ele tira o dado de JF; a Bus2 exporta GTFS, que é o formato que o Google lê, mas não achei prova do vínculo.
3. **Quais apps o usuário usa** e onde cada um falhou (é o "já foi tentado" deste problema).
4. ~~As linhas de exemplo~~ Conferidas (seção própria acima). Faltam os pontos de embarque.
5. ~~A qualidade do tempo real~~ Medido em 4 ônibus (acima). Amostra pequena, num sábado à noite; vale repetir em dia útil nas linhas de exemplo.
6. ~~A diferença de tabela entre a PJF e a base~~ Medido em 20 linhas: não é isolado (5 de 20 diferem). Falta só olhar a 745 à mão.
7. ~~Condições de uso da base~~ Lidas: os termos da Bus2 são omissos sobre a API. Fica como risco aberto, não como pendência de leitura.

8. ~~Os pontos de embarque~~ O usuário não sabe dizer (28/11). Isso é um fato do retrato, não uma pendência: o ponto usado todo dia não tem nome que se consiga falar, e a base só o conhece por endereço. O usuário sabe onde é, não como se chama.

## O retrato, em resumo

- O dado existe, é o oficial do sistema, e é aberto de fato: tabela, traçado, pontos e posição ao vivo.
- **Dor 1 (nada é meu):** os apps dizem ter favoritos; não foi possível ver por dentro. Fica em aberto por que não servem ao usuário.
- **Dor 2 (sentido):** nasce no dado. Ida e volta têm o mesmo nome; só a origem e o fim da viagem distinguem.
- **Dor 3 (estimativa furada):** três causas vistas. Horário de tabela mostrado como se fosse ônibus; previsão que erra dos dois lados mesmo com GPS; e linhas de 7 a 8 saídas por dia, em que um erro custa horas.
- Também pesa: variantes do mesmo número no mesmo sentido, e pontos sem nome.
- Riscos: uso da base por terceiros não é previsto nos termos; tabela da base difere da PJF em parte das linhas.

Portão 2: aberto pelo dono em 28/11.

## Correções de 28/11, 20h45 (depois do agente de dados)

Vêm de `04-brainstorm/dados-por-historia.md`, que conferiu a API com 34 chamadas. Li o arquivo inteiro. As leituras abaixo corrigem o que está escrito acima.

- **O rastreio de 19h07 marcou "passou" um ponto cedo demais.** O número que acompanhei (`seq`) é o **próximo** ponto do carro, não o último que ele passou. Relendo o log com essa regra: a 103 chegou uns 3 minutos antes do previsto (e não 5), e a 104 chegou cerca de 1 minuto **depois** do previsto (e não antes). A 107 parada 12 minutos com a previsão escorregando continua valendo. A conclusão geral se mantém, mais fraca: a previsão erra, para os dois lados, em poucos minutos; o caso grave é o do ônibus que para.
- **As linhas de exemplo não terminam no Centro.** A 151 vai do Filgueiras a Passos; a 100, do Filgueiras a Santa Luzia. O Centro fica no meio do trajeto. O rótulo que sai do dado é "Filgueiras → Passos", não "para o Centro".
- **O bairro não sai sempre do nome do ponto.** Em 88% dos pontos sai por regra simples; no resto precisa de uma regra em três níveis, testada só nessas duas linhas.
- **Uma chamada por ponto responde quase tudo.** `departures` de um ponto traz só as variantes que passam ali, marca ônibus real, dá a quantos pontos ele está (uma subtração) e lista todas as passagens que restam hoje, mais a primeira de amanhã.
- **A tabela calculada no aparelho falha na última saída da noite.** Na 151 de sábado às 22:50, ela diverge de `departures` em 8 a 18 minutos. Não se sabe qual das duas está certa.
- **Conferido por mim às 20h40:** quase todo ponto serve a um só sentido da linha. Na 151, só os 2 pontos finais servem aos dois. Na 100, 6 pontos: os finais e 3 no meio do trajeto.
