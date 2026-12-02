import { describe, expect, it } from "vitest";
import { CLAIM_FIRST_PILOT, claimFirst, claimFirstFor } from "@/lib/vendor-journey/paths";
import { claimFirstEventsOn } from "@/lib/funnel-events";

const base = { PASSWORDLESS_VENDOR_SIGNIN: "on", CLAIM_SAVE_BEFORE_ABN: "on" } as unknown as NodeJS.ProcessEnv;
const env = (mode?: string) => ({ ...base, ...(mode ? { CLAIM_FIRST: mode } : {}) }) as NodeJS.ProcessEnv;

describe("claim-first rollout modes", () => {
  it("off: nobody gets it", () => {
    expect(claimFirst(env())).toBe(false);
    expect(claimFirstFor({ campaign: CLAIM_FIRST_PILOT }, env())).toBe(false);
  });
  it("pilot: only invitations tagged for the pilot", () => {
    expect(claimFirst(env("pilot"))).toBe(true);
    expect(claimFirstFor({ campaign: CLAIM_FIRST_PILOT }, env("pilot"))).toBe(true);
    expect(claimFirstFor({ campaign: null }, env("pilot"))).toBe(false);
    expect(claimFirstFor({ campaign: "instagram-dm" }, env("pilot"))).toBe(false);
  });
  it("on: every invitation", () => {
    expect(claimFirstFor({ campaign: null }, env("on"))).toBe(true);
  });
  it("needs passwordless sign-in and ABN-later too", () => {
    expect(claimFirst({ CLAIM_FIRST: "on" } as unknown as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe("claim-first funnel events", () => {
  it("are recorded in pilot mode as well as on (regression: pilot recorded none)", () => {
    expect(claimFirstEventsOn({ CLAIM_FIRST: "pilot" } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(claimFirstEventsOn({ CLAIM_FIRST: "on" } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(claimFirstEventsOn({ CLAIM_FIRST: "off" } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(claimFirstEventsOn({} as NodeJS.ProcessEnv)).toBe(false);
  });
});
