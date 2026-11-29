import { afterEach } from "vitest";
import { cleanup } from "@testing-library/preact";

afterEach(() => {
  // o teste de contraste roda em node puro, sem DOM
  if (typeof document === "undefined") return;
  cleanup();
  document.body.innerHTML = "";
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  window.history.replaceState(null, "", "/");
});
