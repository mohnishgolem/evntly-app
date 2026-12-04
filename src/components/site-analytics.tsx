"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";
import { redactQuoteLinkTokens } from "@/lib/quote-links";

// Web analytics with secret links redacted: a quote link (/q/<token>), or a
// sign-in page returning to one (?next=%2Fq%2F<token>), is recorded as /q/*.
export function redactAnalyticsEvent(event: BeforeSendEvent): BeforeSendEvent {
  return { ...event, url: redactQuoteLinkTokens(event.url) };
}

export function SiteAnalytics() {
  return <Analytics beforeSend={redactAnalyticsEvent} />;
}
