# Brave Search and ABN Lookup: checked 1 Dec 2026 (nothing signed up, nothing bought)

## ABN Lookup (free): ready, needs your registration

- Official pages: abr.business.gov.au/Tools/WebServices, /Tools/WebServicesAgreement, /Documentation/WebServiceRegistration.
- **Free.** You accept the web services agreement and fill in the registration form; they **email you an authentication GUID** (no processing time stated). The form asks for your details, so you submit it.
- Terms: non-exclusive licence; you may pass relevant extracts to third parties; delete data they tell you was withdrawn; don't present it as government endorsement; either side can end it (30 days' notice from the ABR). No published rate limit or caching rule.
- **The built adapter matches the live service**: a call with a dummy GUID returned `cb({"Abn":"",…,"BusinessName":[],"EntityName":"",…,"Message":"The GUID entered is not recognised as a Registered Party"})`, exactly the fields and wrapper `src/lib/acquisition/discovery/sources.ts` reads.
- To turn on after the GUID arrives: add `ABN_LOOKUP_GUID` to Vercel (Production) and redeploy. It's used to check ABNs on prepared drafts (status, entity name, state); vendors' own ABN entry keeps the offline checksum.

## Brave Search API: **don't activate yet** (terms question)

From brave.com/search/api, the plans page and the API Terms of Use (last updated 1 Sep 2026):
- **Search plan:** prepaid, **US$5 per 1,000 requests**, **US$5 of free credit every month** (about 1,000 searches), 50 requests a second. A credit card is required to subscribe; "no minimums, no surprise bills". What happens when credit runs out isn't stated on the pages read (the linked credit terms weren't read). Payments are non-refundable.
- **Data rights:** you may not "store, cache, or create a database of Search Results … other than transient storage" (§3(b)(i)); no redistribution, no AI training, results destroyed on termination; attribution optional.
- **Why that matters here:** the discovery engine currently keeps each search-sourced candidate's result URL (`sourceUrl`) and uses the result title as a fallback business name in stored previews. That is "storing Search Results". To use Brave within its terms, the engine should use a result only transiently: fetch the business's own website, store only what that site says (with the site's page as the evidence), and drop the candidate if the site can't be fetched. Brave's terms don't address whether keeping the business's own website address (learned from a result) counts; ask Brave before relying on it.
- **Recommendation:** keep `BRAVE_SEARCH_API_KEY` unset. Discovery works today with $0 sources (business websites, OpenStreetMap, your own lists, ABN Lookup). Revisit with (a) the transient-use change above and (b) written confirmation from Brave, or their Enterprise plan.
