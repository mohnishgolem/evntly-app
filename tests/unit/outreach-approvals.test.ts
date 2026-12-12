import { describe, expect, it } from "vitest";
import { arrangeQueue, decisionError, decisionPatch, decisionSchema, splitMessages, type ApprovalRow } from "@/lib/acquisition/approvals";

const id = "00000000-0000-4000-8000-000000000001";
const row = (o: Partial<ApprovalRow>): ApprovalRow => ({
  id,
  kind: "interested_prospect",
  business_name: "X",
  category: "dj",
  channel: "ig",
  messages: ["Hi"],
  why: null,
  gate: "PASS",
  gate_reasons: null,
  approval: "awaiting",
  approved_messages: null,
  reject_reason: null,
  status: "open",
  priority: 500,
  drafted_by: "morning-brief",
  message_sent_at: null,
  sent_channel: null,
  created_at: "2026-12-08T00:00:00Z",
  ...o,
});

describe("arrangeQueue", () => {
  it("puts replies first and FAIL/HELD/held rows apart", () => {
    const q = arrangeQueue([
      row({ id: "a", kind: "interested_prospect" }),
      row({ id: "b", kind: "reply" }),
      row({ id: "c", gate: "FAIL" }),
      row({ id: "d", status: "held" }),
      row({ id: "e", approval: "approved", channel: "fb" }),
      row({ id: "f", approval: "rejected" }),
      row({ id: "g", approval: "approved", message_sent_at: "2026-12-08T01:00:00Z" }),
    ]);
    expect(q.review.map((r) => r.id)).toEqual(["b", "a"]);
    expect(q.readAlone.map((r) => r.id)).toEqual(["c", "d"]);
    expect([...q.toSend.keys()]).toEqual(["fb"]);
    expect(q.decided.map((r) => r.id).sort()).toEqual(["f", "g"]);
  });
});

describe("decisions", () => {
  it("approves the drafted text as-is", () => {
    const r = decisionPatch({ id, decision: "approve" }, { messages: ["Hi", "There"], gate: "WARN" }, "admin");
    expect("patch" in r && r.patch).toMatchObject({ approval: "approved", approved_messages: ["Hi", "There"], approved_by: "admin" });
  });

  it("refuses a plain approve on FAIL or HELD", () => {
    expect("error" in decisionPatch({ id, decision: "approve" }, { messages: ["x"], gate: "FAIL" }, "a")).toBe(true);
    expect("error" in decisionPatch({ id, decision: "approve" }, { messages: ["x"], gate: "HELD" }, "a")).toBe(true);
  });

  it("an edit clears the gate so the session re-checks it", () => {
    const r = decisionPatch({ id, decision: "edit", messages: ["New"] }, { messages: ["x"], gate: "FAIL" }, "a");
    expect("patch" in r && r.patch).toMatchObject({ approval: "edited_approved", approved_messages: ["New"], gate: null });
  });

  it("reject needs a reason", () => {
    expect(decisionSchema.safeParse({ id, decision: "reject", reason: "no" }).success).toBe(false);
    const d = decisionSchema.parse({ id, decision: "reject", reason: "already live" });
    expect(decisionPatch(d, { messages: ["x"], gate: "PASS" }, "a")).toEqual({ patch: { approval: "rejected", reject_reason: "already live" } });
  });

  it("validates edits: 1–4 messages, none empty or too long", () => {
    expect(decisionSchema.safeParse({ id, decision: "edit", messages: [] }).success).toBe(false);
    expect(decisionSchema.safeParse({ id, decision: "edit", messages: ["a", "b", "c", "d", "e"] }).success).toBe(false);
    expect(decisionSchema.safeParse({ id, decision: "edit", messages: ["  "] }).success).toBe(false);
    expect(decisionSchema.safeParse({ id, decision: "edit", messages: ["x".repeat(1001)] }).success).toBe(false);
    expect(decisionSchema.safeParse({ id: "nope", decision: "approve" }).success).toBe(false);
  });

  it("splits the edit box on blank lines", () => {
    expect(splitMessages("Hi Sam\n\n  Saw your work \nlast week\n\n\n")).toEqual(["Hi Sam", "Saw your work \nlast week"]);
  });

  it("maps database refusals to plain words", () => {
    expect(decisionError("approval_blocked: held row")).toMatch(/do-not-contact/);
    expect(decisionError("approval_blocked: gate FAIL")).toMatch(/pre-send check/);
    expect(decisionError("boom")).toBe("Couldn't save the decision.");
  });
});
