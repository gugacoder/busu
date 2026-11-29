import { describe, expect, it } from "vitest";
import { migrateLegacyStorage } from "../src/lib/legacy-storage.ts";

describe("migrateLegacyStorage", () => {
  it("copia cada chave onibus-jf:* para busu:* e remove a antiga", () => {
    const old = {
      "onibus-jf:trajetos": '{"version":1,"journeys":[]}',
      "onibus-jf:lugares": '[{"name":"Casa"}]',
      "onibus-jf:lugares-recentes": "[]",
      "onibus-jf:tema": "dark",
      "onibus-jf:ultimo:abc": '{"savedAt":1}',
    };
    for (const [k, v] of Object.entries(old)) localStorage.setItem(k, v);
    localStorage.setItem("outra", "x");

    expect(migrateLegacyStorage()).toBe(5);

    for (const [k, v] of Object.entries(old)) {
      expect(localStorage.getItem(k)).toBeNull();
      expect(localStorage.getItem(k.replace("onibus-jf:", "busu:"))).toBe(v);
    }
    expect(localStorage.getItem("outra")).toBe("x");
  });

  it("é idempotente", () => {
    localStorage.setItem("onibus-jf:tema", "light");
    expect(migrateLegacyStorage()).toBe(1);
    expect(migrateLegacyStorage()).toBe(0);
    expect(localStorage.getItem("busu:tema")).toBe("light");
    expect(localStorage.getItem("onibus-jf:tema")).toBeNull();
  });

  it("não sobrescreve uma chave nova que já existe", () => {
    localStorage.setItem("onibus-jf:lugares", "antigo");
    localStorage.setItem("busu:lugares", "novo");
    expect(migrateLegacyStorage()).toBe(0);
    expect(localStorage.getItem("busu:lugares")).toBe("novo");
    expect(localStorage.getItem("onibus-jf:lugares")).toBe("antigo");
  });

  it("não lança com storage quebrado", () => {
    const broken = {
      get length(): number {
        throw new Error("bloqueado");
      },
    } as unknown as Storage;
    expect(migrateLegacyStorage(broken)).toBe(0);
  });
});
