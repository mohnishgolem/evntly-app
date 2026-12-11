import { describe, expect, it } from "vitest";
import { claimPaymentsNote, paymentsFaqAnswer, whatEvntlyIs } from "@/lib/founding/payments-copy";

describe("founding page payments copy", () => {
  it("never says payments are switched off while they're on", () => {
    for (const text of [paymentsFaqAnswer(true), whatEvntlyIs("Sydney", true), claimPaymentsNote(true)]) {
      expect(text).not.toMatch(/switched off|payments are off/i);
    }
    expect(paymentsFaqAnswer(true)).toMatch(/pay online/i);
  });

  it("keeps the pay-directly wording while payments are off", () => {
    expect(paymentsFaqAnswer(false)).toMatch(/switched off/);
    expect(whatEvntlyIs("Sydney", false)).toMatch(/pay you directly/);
    expect(claimPaymentsNote(false)).toMatch(/switched off/);
  });
});
