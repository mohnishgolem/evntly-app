import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SaveNotice } from "@/components/vendor-journey/save-notice";

const text = (p: Parameters<typeof SaveNotice>[0]) =>
  renderToStaticMarkup(createElement(SaveNotice, p))
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'");

// 22 Dec 2026: an owner confirmed by the email's button, read "is saved to
// your account" and left; her prepared profile was never saved.
describe("Save screen notice", () => {
  it("a prepared profile: says it isn't saved yet and what to press", () => {
    const t = text({ name: "Test Celebrant", assisted: true, agreementOnFile: false });
    expect(t).toContain("One step left");
    expect(t).toContain("Test Celebrant isn't saved yet");
    expect(t).toContain("tick the agreement below, then tap Save my listing");
    expect(t).not.toMatch(/is saved/);
  });
  it("doesn't ask for a tick when the agreement is already on file", () => {
    const t = text({ name: "", assisted: true, agreementOnFile: true });
    expect(t).toContain("Your profile isn't saved yet: tap Save my listing");
    expect(t).not.toContain("tick the agreement");
  });
  it("their own draft: never claims it's saved before they save it", () => {
    const t = text({ name: "Test DJ", assisted: false, agreementOnFile: false });
    expect(t).toContain("Save it below to finish");
    expect(t).not.toMatch(/is saved/);
  });
});
