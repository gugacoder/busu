[← índice da frente](README.md)

# 3. A solução: brainstorming, dor e ganho, histórias de usuário

Fase aberta pelo dono em 28/11, que sugeriu brainstorming e análise de dor e ganho para chegar às histórias de usuário. Ainda sem tela e sem código: aqui só se decide **o que** o app faz pelo usuário.

## 3.1 Brainstorming (tudo o que poderia ajudar, sem filtrar)

| # | ideia | de onde vem no retrato |
|---|---|---|
| A | Guardar "meus ônibus": linha + sentido + ponto, uma vez | dor 1 |
| B | Dizer o sentido por de onde a viagem sai e onde termina ("sai do Filgueiras, termina no Centro"), e não pelo nome | ida e volta têm o mesmo nome no dado |
| C | Deixar o usuário dar o próprio nome ao sentido e ao ponto ("descendo", "ponto de casa") | pontos sem nome; o usuário sabe onde é, não como se chama |
| D | Guardar o ponto **estando nele** (o celular acha o ponto mais próximo) ou tocando no mapa | o usuário não sabe dizer o ponto |
| E | Separar com clareza ônibus real (com GPS) de horário de tabela | 1 de 6 horários tinha carro por trás |
| F | Mostrar o fato cru do GPS ("a 5 pontos, visto há 40 s") em vez de confiar só na previsão | previsão errou dos dois lados |
| G | Avisar quando o ônibus real parou ou sumiu | 107 parada 12 min com previsão escorregando |
| H | Mostrar sempre a saída seguinte e a última do dia | linhas de 7 a 8 saídas; perder uma custa 2 h |
| I | Juntar linhas que servem ao mesmo trajeto ("próximo para o Centro: 151 ou 100") | 151 e 100 saem do mesmo trecho |
| J | Só mostrar as viagens que passam no ponto do usuário | variantes do mesmo número |
| K | Funcionar com sinal ruim: último dado, com a hora dele | uso na rua |
| L | Avisar a hora de sair de casa | pergunta "dá tempo?" |
| M | Mostrar primeiro o que faz sentido agora (de manhã a descida, à noite a subida; ou pelo lugar onde o usuário está) | rotina que se repete |
| N | Aprender a confiabilidade de cada horário ("este costuma atrasar 10 min") | previsão fraca |
| O | Dizer de onde vem a tabela e de quando é | base difere da PJF em 5 de 20 linhas |
| P | Atalho na tela inicial do celular | abrir sem procurar |
| Q | Busca geral, mapa da cidade, planejador de rota, outras cidades | é o que os apps já fazem |

## 3.2 Dor e ganho

Dor: quanto da dor confirmada a ideia tira (dor 1 = nada é meu, dor 2 = sentido, dor 3 = estimativa furada). Custo: esforço e risco, pelo que o inventário mostrou.

| # | tira qual dor | ganho | custo | veredito |
|---|---|---|---|---|
| A | dor 1 inteira | alto | baixo | **entra** |
| B | dor 2 inteira | alto | baixo (o dado tem os pontos de início e fim) | **entra** |
| D | destrava a A (sem isso o usuário não consegue cadastrar) | alto | médio (localização do celular + ponto mais próximo) | **entra** |
| E | dor 3, a causa principal | alto | baixo (o dado já marca) | **entra** |
| F | dor 3 | alto | baixo | **entra** |
| H | dor 3 (o custo de errar) | alto | baixo | **entra** |
| J | dor 3 (ônibus que "não passa" porque é outra variante) | alto | baixo (sai de graça ao consultar por ponto) | **entra** |
| K | dor 3 (na rua) | médio | médio | **entra** |
| G | dor 3 | médio | médio (precisa acompanhar o carro no tempo) | entra depois |
| I | dor 1 (menos cartões, uma resposta) | médio | médio | entra depois |
| C | dor 2, conforto | médio | baixo | entra depois |
| M | dor 1, conforto | médio | médio | entra depois |
| P | dor 1 | médio | médio (ícones e instalação) | entra depois |
| O | confiança | baixo | baixo | entra depois |
| L | "dá tempo?" | médio | alto (aviso em segundo plano) | fica para mais tarde |
| N | dor 3 | alto no longo prazo | alto (meses de coleta) | fica para mais tarde |
| Q | nenhuma | nenhum | alto | **fora** |

## 3.3 Histórias de usuário

Cada história diz qual dor resolve. "Pronto quando" é o critério de aceite.

**Essenciais**

1. **Guardar o meu ônibus.** Como passageiro que pega sempre os mesmos ônibus, quero guardar uma vez a linha, o sentido e o ponto, para nunca mais procurar no meio de todas as linhas. *(dor 1)*
   Pronto quando: guardo um ônibus e, ao abrir o app de novo, ele está lá sem eu fazer nada.
2. **Escolher o sentido sem ler o itinerário.** Ao guardar, quero escolher o sentido por onde a viagem começa e termina, para saber qual desce e qual sobe. *(dor 2)*
   Pronto quando: na 151, as duas opções aparecem diferentes entre si (por exemplo "sai do Filgueiras, termina no Centro" e o inverso), e nenhuma se chama só "151 - Filgueiras".
3. **Guardar o ponto sem saber o nome dele.** Quero marcar o meu ponto estando nele, ou tocando onde ele fica, porque sei onde é e não como se chama. *(destrava a 1)*
   Pronto quando: parado no ponto, o app me mostra o ponto certo daquela linha e sentido para eu confirmar.
4. **Ver quando passa, sem toque.** Ao abrir o app, quero ver para cada ônibus meu quando é a próxima passagem no meu ponto. *(a pergunta do problema)*
   Pronto quando: a resposta está na primeira tela, sem nenhum toque.
5. **Saber se posso confiar.** Quero ver se a próxima passagem é um ônibus de verdade, com GPS, ou só um horário de tabela. *(dor 3)*
   Pronto quando: as duas situações são impossíveis de confundir à primeira vista.
6. **Ver onde o ônibus está.** Quando há ônibus de verdade, quero saber a quantos pontos ele está e há quanto tempo foi visto, para decidir por mim e não depender da previsão. *(dor 3)*
   Pronto quando: vejo a distância em pontos e a idade da informação.
7. **Saber o custo de perder.** Quero ver a saída seguinte e a última do dia, porque nas minhas linhas o próximo pode demorar duas horas. *(dor 3)*
   Pronto quando: cada ônibus meu mostra a próxima, a seguinte e a última de hoje.
8. **Só o que passa no meu ponto.** Quero ver apenas as viagens que de fato passam no meu ponto, porque o mesmo número tem trajetos diferentes. *(dor 3)*
   Pronto quando: uma variante que não passa no meu ponto nunca aparece.
9. **Aguentar sinal ruim.** Na rua, sem rede, quero ver a última informação e de que hora ela é. *(dor 3)*
   Pronto quando: sem rede não há tela vazia nem informação velha passando por nova.

**Depois**

10. **Aviso de ônibus parado ou sumido.** Quero ser avisado quando o ônibus que eu espero parou de andar ou sumiu. *(dor 3)*
11. **Um trajeto, várias linhas.** Quero juntar linhas que me servem igual (151 e 100) numa resposta só: "o próximo para o Centro". *(dor 1)*
12. **Os meus nomes.** Quero dar o meu nome ao ponto e ao sentido ("ponto de casa", "descendo"). *(dor 2)*
13. **O que importa agora, primeiro.** Quero ver primeiro o ônibus que faz sentido para a hora e o lugar. *(dor 1)*
14. **Na tela inicial do celular.** Quero abrir o app como qualquer outro, com ícone próprio. *(dor 1)*
15. **De onde vem a tabela.** Quero saber a fonte e a data dos horários. *(confiança)*

**Mais tarde:** aviso da hora de sair; confiabilidade aprendida de cada horário.

**Fora:** busca geral, mapa da cidade, planejador de rota, outras cidades.

## O que ainda pode derrubar isto

- Não vi por dentro por que os favoritos do Moov e do Cittamobi não servem ao usuário. Se servirem, as histórias 1 e 4 já existem lá, e o que falta são a 2, a 5, a 6 e a 7.
- A base não é oficial para terceiros.
- Barbosa Lage, Rodoviária e São Mateus: não sei se entram no exemplo como linhas ou como destinos. Não muda as histórias, muda os primeiros cartões.

> Rascunho de tela adiantado por engano em 28/11: descartado. A tela só se desenha depois, com a skill mobile-first-app.
