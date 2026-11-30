import type { ComponentType } from "preact";
import { Shell } from "./shell/Shell.tsx";
import { usePath } from "./router/router.tsx";
import { NotFoundPage, SettingsPage } from "./pages/pages.tsx";
import { ExplorePage } from "./pages/Explore.tsx";
import { InvitePage } from "./access/InvitePage.tsx";
import { PeoplePage } from "./access/PeoplePage.tsx";
import { NewRoutePage } from "./pages/NewRoute.tsx";
import { MyRoutesPage } from "./pages/MyRoutes.tsx";
import { Vitrine } from "./pages/Vitrine.tsx";

const ROUTES: Record<string, ComponentType> = {
  "/": MyRoutesPage,
  "/novo": NewRoutePage,
  "/explorar": ExplorePage,
  "/ajustes": SettingsPage,
  "/ajustes/convidar": InvitePage,
  "/ajustes/pessoas": PeoplePage,
};

// A vitrine existe só em desenvolvimento (no build, este ramo some).
if (import.meta.env.DEV) ROUTES["/vitrine"] = Vitrine;

export function App() {
  const path = usePath();
  const Page = ROUTES[path] ?? NotFoundPage;
  return (
    <Shell>
      <Page />
    </Shell>
  );
}
