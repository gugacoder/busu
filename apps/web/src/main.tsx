import { render } from "preact";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/components.css";
import "./styles/journeys.css";
import "./styles/new-route.css";
import "./styles/places.css";
import { App } from "./app.tsx";
import { migrateLegacyStorage } from "./lib/legacy-storage.ts";
import { initTheme } from "./theme/theme.ts";
import { syncPathFromLocation } from "./router/router.tsx";
import { registerServiceWorker } from "./pwa/register.ts";

// antes de qualquer leitura de localStorage: traz os dados guardados com o nome antigo do app
migrateLegacyStorage();
initTheme();
syncPathFromLocation();
render(<App />, document.getElementById("app")!);
registerServiceWorker();
