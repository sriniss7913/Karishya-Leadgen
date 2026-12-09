import {
  ApifyDeepScanStatus,
  LeadStatus,
  PhoneRevealStatus,
  PrismaClient,
} from "@prisma/client";
import { normalizeCompanyName } from "../src/lib/normalize";

const prisma = new PrismaClient();

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

async function main() {
  console.log("Seeding Karishya B2B Job-Lead Discovery database...");

  const sampleLeads = [
    {
      companyName: "FinStack Payments Pvt Ltd",
      website: "https://finstackpayments.in",
      domain: "finstackpayments.in",
      linkedinUrl: "https://www.linkedin.com/company/finstack-payments",
      industry: "FinTech / B2B Payments SaaS",
      industryDomain: "BFSI & FinTech",
      companySize: "120-250 employees",
      isConsultancy: false,
      isBlacklisted: false,
      leadScore: 100,
      status: LeadStatus.NEW,
      lastEnrichedAt: new Date(),
      outreachPitch:
        "Hi Priya, noticed FinStack Payments is urgently hiring for a Senior React Developer and Java Backend Engineer in Bengaluru with immediate joiner requirements. Our specialized tech recruitment desk maintains a pre-vetted bench of FinTech full-stack engineers ready to interview within 48 hours. Would you be open to a quick 10-minute call this week to see if we can help close these roles faster?",
      jobSignals: [
        {
          jobTitle: "Senior React Developer",
          location: "Bengaluru",
          portalSource: "LinkedIn",
          jobUrl: "https://www.linkedin.com/jobs/view/seed-finstack-react-bengaluru",
          urgencySignals: "Immediate joiner, High priority product sprint",
          postedTimeframe: "2 days ago",
          postedAt: daysAgo(2),
          salaryText: "₹22L – ₹32L PA",
          jobPosterName: "Priya Narayanan",
          jobPosterProfileUrl: "https://www.linkedin.com/in/priya-narayanan-ta",
        },
        {
          jobTitle: "Java Backend Engineer (Spring Boot / Kafka)",
          location: "Bengaluru",
          portalSource: "Naukri",
          jobUrl: "https://www.naukri.com/job-listings-seed-finstack-java-bengaluru",
          urgencySignals: "Multiple openings (3 positions), Urgent",
          postedTimeframe: "1 day ago",
          postedAt: daysAgo(1),
          salaryText: "₹20L – ₹28L PA",
        },
      ],
      decisionMakers: [
        {
          fullName: "Priya Narayanan",
          designation: "Head of Talent Acquisition",
          email: "priya.n@finstackpayments.in",
          emailStatus: "verified",
          phoneOrWhatsapp: "+91 98450 11234",
          phoneRevealStatus: PhoneRevealStatus.REVEALED,
          linkedinProfileUrl: "https://www.linkedin.com/in/priya-narayanan-ta",
          confidenceNote: "Company careers page & indexed LinkedIn profile",
        },
      ],
    },
    {
      companyName: "Kovai CloudOps Systems Ltd",
      website: "https://kovaicloudops.io",
      domain: "kovaicloudops.io",
      linkedinUrl: "https://www.linkedin.com/company/kovai-cloudops",
      industry: "Enterprise Cloud & DevOps Automation",
      industryDomain: "IT & Software",
      companySize: "50-120 employees",
      isConsultancy: false,
      isBlacklisted: false,
      leadScore: 80,
      status: LeadStatus.QUALIFIED,
      lastEnrichedAt: new Date(),
      outreachPitch:
        "Hello Karthik, I saw Kovai CloudOps is actively scaling its Chennai engineering pod with immediate openings for Site Reliability Engineers and a Technical Sales Manager. We specialize in placing niche DevOps and B2B SaaS sales talent across Tamil Nadu and remote India on a success-fee model. Happy to share 3 screened profiles matching your stack if you're open to external support.",
      jobSignals: [
        {
          jobTitle: "Site Reliability Engineer (AWS / Kubernetes)",
          location: "Chennai",
          portalSource: "Naukri",
          jobUrl: "https://www.naukri.com/job-listings-seed-kovai-sre-chennai",
          urgencySignals: "Immediate joiner preferred",
          postedTimeframe: "3 days ago",
          postedAt: daysAgo(3),
        },
        {
          jobTitle: "Enterprise Sales Manager - SaaS",
          location: "Chennai",
          portalSource: "Indeed",
          jobUrl: "https://in.indeed.com/viewjob?jk=seed-kovai-sales-chennai",
          urgencySignals: "Actively hiring",
          postedTimeframe: "4 days ago",
          postedAt: daysAgo(4),
        },
      ],
      decisionMakers: [
        {
          fullName: "Karthik Subramanian",
          designation: "Co-Founder & VP Engineering",
          email: "karthik@kovaicloudops.io",
          emailStatus: "mx_valid",
          phoneOrWhatsapp: "+91 98401 77890",
          phoneRevealStatus: PhoneRevealStatus.REVEALED,
          linkedinProfileUrl: "https://www.linkedin.com/in/karthik-subramanian-cloudops",
          confidenceNote: "Official leadership page & press release",
        },
      ],
    },
    {
      companyName: "MediBridge HealthTech Inc",
      website: "https://medibridgehealth.com",
      domain: "medibridgehealth.com",
      linkedinUrl: "https://www.linkedin.com/company/medibridge-healthtech",
      industry: "Digital Healthcare & Diagnostics",
      industryDomain: "Healthcare & Pharma",
      companySize: "200-500 employees",
      isConsultancy: false,
      isBlacklisted: false,
      leadScore: 75,
      status: LeadStatus.CONTACTED,
      lastEnrichedAt: new Date(),
      outreachPitch:
        "Hi Ananya, congrats on MediBridge HealthTech's expansion — I noticed your urgent openings for a Full-Stack Node.js Engineer and QA Automation Lead on Shine and LinkedIn. Our agency has a dedicated HealthTech hiring pod that consistently cuts time-to-hire by 40% for remote India product teams. Let me know if we can send over a curated shortlist for your engineering managers.",
      jobSignals: [
        {
          jobTitle: "Full-Stack Node.js & Next.js Developer",
          location: "Remote India",
          portalSource: "Shine",
          jobUrl: "https://www.shine.com/jobs/seed-medibridge-fullstack-remote",
          urgencySignals: "Walk-in / Immediate hiring drive",
          postedTimeframe: "2 days ago",
          postedAt: daysAgo(2),
        },
      ],
      decisionMakers: [
        {
          fullName: "Ananya Deshmukh",
          designation: "Senior HR Business Partner",
          email: "ananya.hr@medibridgehealth.com",
          emailStatus: "mx_valid",
          phoneOrWhatsapp: null,
          phoneRevealStatus: PhoneRevealStatus.NOT_REQUESTED,
          linkedinProfileUrl: "https://www.linkedin.com/in/ananya-deshmukh-hr",
          confidenceNote: "Company contact directory & LinkedIn search",
        },
      ],
    },
  ];

  for (const lead of sampleLeads) {
    const normalizedName = normalizeCompanyName(lead.companyName);
    const existing = await prisma.companyLead.findUnique({
      where: { normalizedName },
    });

    if (existing) {
      console.log(`Skipping existing seed lead: ${lead.companyName}`);
      continue;
    }

    await prisma.companyLead.create({
      data: {
        companyName: lead.companyName,
        normalizedName,
        website: lead.website,
        domain: lead.domain,
        linkedinUrl: lead.linkedinUrl,
        industry: lead.industry,
        industryDomain: lead.industryDomain,
        companySize: lead.companySize,
        isConsultancy: lead.isConsultancy,
        isBlacklisted: lead.isBlacklisted,
        leadScore: lead.leadScore,
        status: lead.status,
        outreachPitch: lead.outreachPitch,
        lastEnrichedAt: lead.lastEnrichedAt,
        apifyDeepScanStatus: ApifyDeepScanStatus.SUCCEEDED,
        jobSignals: {
          create: lead.jobSignals,
        },
        decisionMakers: {
          create: lead.decisionMakers,
        },
      },
    });
    console.log(`Seeded lead: ${lead.companyName}`);
  }

  const existingCampaigns = await prisma.searchCampaign.count();
  if (existingCampaigns === 0) {
    await prisma.searchCampaign.createMany({
      data: [
        {
          name: "South India IT & Software Hiring",
          industryDomain: "IT & Software",
          targetRoles: ["IT & Software"],
          locations: ["Chennai", "Bengaluru", "Remote India"],
          portals: ["LinkedIn", "Naukri", "Shine", "Indeed"],
          isActive: true,
        },
        {
          name: "Tamil Nadu Manufacturing & Auto Cluster",
          industryDomain: "Manufacturing & Automotive",
          targetRoles: ["Manufacturing & Automotive"],
          locations: ["Chennai", "Coimbatore", "Hosur"],
          portals: ["LinkedIn", "Naukri"],
          isActive: false,
        },
      ],
    });
    console.log("Seeded default search campaigns.");
  }

  await prisma.systemSetting.upsert({
    where: { key: "active_ai_model" },
    update: {},
    create: {
      key: "active_ai_model",
      value: "gemini-3.5-flash",
      updatedBy: "system",
    },
  });

  console.log("Seed completed successfully.");
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
