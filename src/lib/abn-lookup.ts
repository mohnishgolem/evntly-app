// ABN Lookup (Australian Business Register), so a vendor confirms the
// registered name instead of retyping details. Free; needs a GUID the
// owner registers at abr.business.gov.au, set as ABR_GUID. Without it the
// lookup is off and the ABN checksum check works as before. Never blocks
// saving: the register can be slow or down.

export type AbnDetails = { name: string; active: boolean; gst: boolean; state: string | null; postcode: string | null };

export function abnLookupOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return /^[0-9a-f-]{30,40}$/i.test(env.ABR_GUID ?? "");
}

/** Reads the register's JSONP answer. Pure, so it's tested without the network. */
export function parseAbnDetails(body: string): AbnDetails | null {
  const m = /^[^(]*\(([\s\S]*)\)\s*;?\s*$/.exec(body.trim());
  if (!m) return null;
  let d: Record<string, unknown>;
  try {
    d = JSON.parse(m[1]);
  } catch {
    return null;
  }
  if (typeof d.Message === "string" && d.Message.trim()) return null;
  const names = Array.isArray(d.BusinessName) ? (d.BusinessName as unknown[]).filter((x): x is string => typeof x === "string" && !!x.trim()) : [];
  const name = (typeof d.EntityName === "string" && d.EntityName.trim()) || names[0] || "";
  if (!name) return null;
  return {
    name: name.trim().slice(0, 200),
    active: String(d.AbnStatus ?? "").toLowerCase() === "active",
    gst: typeof d.Gst === "string" && !!d.Gst.trim(),
    state: typeof d.AddressState === "string" && d.AddressState ? d.AddressState : null,
    postcode: typeof d.AddressPostcode === "string" && d.AddressPostcode ? d.AddressPostcode : null,
  };
}

export async function fetchAbnDetails(abn: string, fetchImpl: typeof fetch = fetch): Promise<AbnDetails | null> {
  if (!abnLookupOn() || !/^\d{11}$/.test(abn)) return null;
  const url = `https://abr.business.gov.au/json/AbnDetails.aspx?abn=${abn}&callback=c&guid=${encodeURIComponent(process.env.ABR_GUID!)}`;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(4000), cache: "no-store" });
    if (!res.ok) return null;
    return parseAbnDetails(await res.text());
  } catch {
    return null;
  }
}
