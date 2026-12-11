export interface OutreachTemplateVars {
  companyName: string;
  contactName?: string | null;
  jobTitle?: string | null;
  industryDomain?: string | null;
  location?: string | null;
}

export interface FollowUpTemplateSpec {
  stepNumber: 1 | 2 | 3;
  title: string;
  shortTitle: string;
  subtitle: string;
  subjectTemplate: string;
  bodyTemplate: string;
}

export const FOLLOWUP_STEP_TEMPLATES: FollowUpTemplateSpec[] = [
  {
    stepNumber: 1,
    title: "Follow-Up 1 (Initial Outreach)",
    shortTitle: "Follow-Up 1",
    subtitle: "Initial Outreach",
    subjectTemplate: "Pre-vetted candidates for {{jobTitle}} at {{companyName}}",
    bodyTemplate: `Hi {{contactName}},

I noticed {{companyName}} is actively hiring for {{jobTitle}} ({{location}}). We maintain an active, pre-screened bench of qualified professionals in {{industryDomain}} ready to interview within 48 hours.

Would you be open to reviewing 2–3 tailored candidate profiles this week?

Best regards,`,
  },
  {
    stepNumber: 2,
    title: "Follow-Up 2 (Value / Case Study Nudge)",
    shortTitle: "Follow-Up 2",
    subtitle: "Value / Case Study Nudge",
    subjectTemplate: "Quick follow-up: closing {{jobTitle}} faster for {{companyName}}",
    bodyTemplate: `Hi {{contactName}},

Following up on my note regarding the {{jobTitle}} opening at {{companyName}}.

For fast-growing teams in {{industryDomain}}, we handle end-to-end technical screening on a pure success-fee model (with a 90-day replacement guarantee), cutting time-to-hire by over 50%.

Happy to share 3 screened profiles for {{jobTitle}} if external bandwidth would help right now.

Best regards,`,
  },
  {
    stepNumber: 3,
    title: "Follow-Up 3 (Final Check-In)",
    shortTitle: "Follow-Up 3",
    subtitle: "Final Check-In",
    subjectTemplate: "Should I keep {{companyName}} on file for {{jobTitle}}?",
    bodyTemplate: `Hi {{contactName}},

I wanted to check in one final time regarding {{companyName}}'s {{jobTitle}} hiring. If you've already closed the role or prefer handling it in-house right now, no problem at all.

If you'd like backup candidates ready whenever priority roles open up in {{industryDomain}}, just reply to this email and I'll send a curated shortlist over.

Best regards,`,
  },
];

export function renderOutreachTemplate(
  template: string,
  vars: OutreachTemplateVars
): string {
  const contact = vars.contactName?.trim() || "Hiring Team";
  const job = vars.jobTitle?.trim() || "your open positions";
  const domain = vars.industryDomain?.trim() || "your sector";
  const loc = vars.location?.trim() || "India";

  return template
    .replace(/\{\{\s*companyName\s*\}\}/gi, vars.companyName)
    .replace(/\{\{\s*contactName\s*\}\}/gi, contact)
    .replace(/\{\{\s*jobTitle\s*\}\}/gi, job)
    .replace(/\{\{\s*industryDomain\s*\}\}/gi, domain)
    .replace(/\{\{\s*location\s*\}\}/gi, loc);
}
