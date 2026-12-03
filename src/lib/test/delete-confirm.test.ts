import { describe, expect, it, vi } from "vitest";
import { confirmAndDelete, deleteLabel } from "../delete-confirm";

describe("confirmAndDelete", () => {
  it("verwijdert meteen als er geen vraag is", () => {
    const onDelete = vi.fn();
    const ask = vi.fn(() => false);
    expect(confirmAndDelete(onDelete, undefined, ask)).toBe(true);
    expect(onDelete).toHaveBeenCalledOnce();
    expect(ask).not.toHaveBeenCalled();
  });

  it("vraagt eerst en verwijdert bij ja", () => {
    const onDelete = vi.fn();
    const ask = vi.fn(() => true);
    expect(confirmAndDelete(onDelete, "Weghalen?", ask)).toBe(true);
    expect(ask).toHaveBeenCalledWith("Weghalen?");
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("doet niets bij nee", () => {
    const onDelete = vi.fn();
    expect(confirmAndDelete(onDelete, "Weghalen?", () => false)).toBe(false);
    expect(onDelete).not.toHaveBeenCalled();
  });
});

describe("deleteLabel", () => {
  it("noemt wat er weggaat", () => {
    expect(deleteLabel("Melk")).toBe("Melk verwijderen");
  });
  it("valt terug op Verwijderen zonder naam", () => {
    expect(deleteLabel("  ")).toBe("Verwijderen");
  });
});
