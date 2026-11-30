/*
  O aviso de privacidade da tela de entrada e o contato para excluir a conta (também nos Ajustes).
  Só diz o que o código faz: mudou o que o app guarda ou manda para fora, mude aqui também.
*/

/** O único lugar do código com o endereço de contato. */
export const CONTACT_EMAIL = "suporte@codr.studio";

/** "para excluir a conta, escreva para …" */
export function DeleteAccountContact() {
  return (
    <>
      Para excluir a conta, escreva para{" "}
      <a class="contact" href={`mailto:${CONTACT_EMAIL}`}>
        {CONTACT_EMAIL}
      </a>
      .
    </>
  );
}

export function PrivacyNotice() {
  return (
    <section class="privacy" aria-label="Privacidade">
      <p>
        O Busu guarda seu e-mail, trajetos, lugares e tema para funcionar nos seus aparelhos. <DeleteAccountContact />
      </p>
      <details>
        <summary>Saiba mais</summary>
        <h2>No servidor do Busu</h2>
        <p>
          Seu e-mail, trajetos, lugares guardados (que podem incluir a sua casa) e tema. Eles ficam até você apagar cada um ou a conta ser
          excluída; sair ou deixar a sessão vencer não os apaga. Se houver cópias de segurança, elas podem guardar esses dados por mais tempo. De cada sessão ficam o e-mail, as datas de entrada,
          de uso e de validade, e um código que reconhece o aparelho. Se o acesso for removido, as sessões deixam de valer, mas esses dados ficam
          até a data de validade. Uma sessão vencida pode continuar no disco até a próxima gravação das sessões.
        </p>
        <p>
          Para limitar abusos, o servidor usa na memória o endereço de rede (IP) e o e-mail de quem pede um código, mesmo que a pessoa não
          entre. Esses limites contam até 24 horas, mas só são limpos quando chega outro pedido depois disso, ou quando o servidor reinicia. Os
          registros do login mostram só a primeira letra do e-mail e o que vem depois do @; eles têm limite de tamanho, não de tempo.
        </p>
        <p>
          Para buscar ônibus, o app manda ao servidor a origem e o destino; com “Onde estou”, a origem é a sua posição. Esses dados vão no
          endereço (URL) do pedido. As buscas de endereço ficam na memória do servidor por até 1 hora, sem o seu e-mail. Enquanto seu pedido de acesso espera, o app não envia seus trajetos e
          lugares.
        </p>
        <h2>Pedidos, convites e operators</h2>
        <p>
          Para entrar, você precisa de aprovação ou de um convite. De quem está na fila guardamos o e-mail, as datas, a situação e quem convidou;
          sem resposta, o pedido vence em 30 dias. De quem foi recusado ou removido, isso fica até um operator liberar o e-mail ou a conta ser
          excluída. Remover o acesso não apaga os dados da conta.
        </p>
        <p>
          Os operators cuidam da entrada no Busu. Eles veem o e-mail de quem pediu acesso, de quem usa o app, de quem foi convidado, recusado ou
          removido, dos outros operators, e quem convidou quem. Essas telas não mostram trajetos nem lugares. As ações deles e os convites
          enviados ou cancelados ficam num histórico por até 180 dias, com os e-mails envolvidos.
        </p>
        <p>
          Quem convida informa o e-mail de outra pessoa. Guardamos esse e-mail no convite, que vale 14 dias, e no histórico. O e-mail do convite
          mostra à pessoa convidada o endereço de quem convidou. Para limitar esses e-mails, guardamos por até 30 dias as datas de envio e um
          código derivado do endereço.
        </p>
        <p>
          Todo e-mail de convite traz um link para não receber mais convites. Se você usar o link, guardamos um código derivado do seu e-mail, não
          o endereço, até a conta ser excluída. O código para entrar e o aviso de aprovação continuam chegando.
        </p>
        <h2>Neste aparelho</h2>
        <p>
          Uma cópia dos seus trajetos, lugares e tema, o e-mail da conta, os lugares usados há pouco e os últimos horários vistos, para abrir
          sem internet. “Sair” apaga essa cópia, menos o tema. Se o seu acesso for removido, o app faz o mesmo quando o aparelho se conectar.
          “Sair de todos os aparelhos” encerra as sessões, mas só apaga a cópia deste aparelho.
        </p>
        <p>
          Na tela Explorar, o endereço da página leva as coordenadas e os nomes dos lugares. Ele pode ficar no histórico do navegador, que
          “Sair” não limpa. Ao recarregar ou abrir esse link, ele pode chegar ao servidor.
        </p>
        <h2>Cookies e sessão</h2>
        <p>
          São dois: um mantém você na conta e o outro liga o código a este navegador, por até 10 minutos. No padrão do app, a sessão acaba após
          60 dias sem uso e, mesmo em uso, 1 ano depois da entrada. Quem opera o servidor pode mudar esses prazos.
        </p>
        <h2>Outros serviços</h2>
        <ul>
          <li>
            <b>Hostinger:</b> nosso servidor manda o endereço de destino e o texto dos e-mails (códigos, avisos e convites). O texto do convite
            inclui o e-mail de quem convidou.
          </li>
          <li>
            <b>Photon:</b> nosso servidor manda o texto digitado na busca de endereço.
          </li>
          <li>
            <b>Mobilibus:</b> nosso servidor pede os dados dos ônibus pelos números de pontos, linhas e viagens. Seu e-mail não vai.
          </li>
          <li>
            <b>OpenStreetMap:</b> quando você abre o mapa, seu navegador pede as imagens direto a eles, que recebem seu IP e a área mostrada.
          </li>
        </ul>
        <h2>Excluir a conta</h2>
        <p>
          A exclusão é feita por uma pessoa, a pedido, pelo contato acima. Ela também apaga o seu pedido de acesso, os convites que você enviou,
          o seu e-mail nos convites que recebeu e a escolha de não receber convites. No histórico, um marcador toma o lugar do seu e-mail.
        </p>
        <p>
          Por 1 ano, podem ficar um código derivado do seu e-mail, quantos convites você já usou e se o acesso foi recusado ou removido. Isso evita
          que alguém exclua a conta para ganhar mais convites ou escapar de uma recusa. Quando um pedido sai da fila ou um operator libera um
          e-mail, só o contador de convites usados, se houver, fica guardado assim, também por 1 ano. Se você voltar a entrar com esse e-mail, esses dados voltam
          a ficar ligados a ele.
        </p>
      </details>
    </section>
  );
}
