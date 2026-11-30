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
          Seu e-mail, trajetos, lugares guardados (que podem incluir a sua casa) e tema. De cada sessão ficam o e-mail, as datas de entrada,
          de uso e de validade, e um código que reconhece o aparelho. O endereço de rede (IP) é usado, na memória, para limitar abusos. Os
          registros do login mostram só a primeira letra do e-mail e o que vem depois do @.
        </p>
        <p>
          Para buscar ônibus, o app manda ao servidor a origem e o destino; com “Onde estou”, a origem é a sua posição. As buscas de endereço
          ficam por um tempo na memória do servidor, sem o seu e-mail.
        </p>
        <h2>Neste aparelho</h2>
        <p>
          Uma cópia dos seus trajetos, lugares e tema, o e-mail da conta, os lugares usados há pouco e os últimos horários vistos, para abrir
          sem internet. “Sair” apaga essa cópia, menos o tema.
        </p>
        <h2>Cookies e sessão</h2>
        <p>
          São dois: um mantém você na conta e o outro liga o código a este navegador, por até 10 minutos. No padrão do app, a sessão acaba após
          60 dias sem uso e, mesmo em uso, 1 ano depois da entrada. Quem opera o servidor pode mudar esses prazos.
        </p>
        <h2>Outros serviços</h2>
        <ul>
          <li>
            <b>Hostinger:</b> nosso servidor manda seu e-mail e o código, para enviar a mensagem.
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
        <p>A exclusão é feita por uma pessoa, a pedido, pelo contato acima.</p>
      </details>
    </section>
  );
}
