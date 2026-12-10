/**
 * Static, zero-token role expansion rules for 14 Indian B2B industry domains.
 * Replaces dynamic AI query expansion with deterministic role lists, smart sampling,
 * and grouped Boolean OR queries for LinkedIn / multi-portal Apify scrapers.
 */
export const DOMAIN_ROLE_EXPANSIONS: Record<string, string[]> = {
  "IT & Software": [
    "Software Engineer",
    "Senior Software Engineer",
    "Full Stack Developer",
    "Backend Developer",
    "Frontend Developer",
    "Web Developer",
    "Java Developer",
    "Python Developer",
    ".NET Developer",
    "Node.js Developer",
    "React Developer",
    "Angular Developer",
    "Golang Developer",
    "PHP Laravel Developer",
    "Android Developer",
    "iOS Developer",
    "Flutter Developer",
    "React Native Developer",
    "DevOps Engineer",
    "Cloud Engineer",
    "AWS Solutions Architect",
    "Azure Cloud Engineer",
    "Site Reliability Engineer",
    "Kubernetes Engineer",
    "System Administrator",
    "Network Engineer",
    "Data Engineer",
    "Data Analyst",
    "Data Scientist",
    "Machine Learning Engineer",
    "AI Engineer",
    "Prompt Engineer",
    "QA Automation Engineer",
    "Cybersecurity Analyst",
    "SAP ABAP Consultant",
    "Salesforce Developer",
  ],
  "FinTech & Banking": [
    "FinTech Product Manager",
    "Payment Gateway Engineer",
    "Core Banking Consultant",
    "Blockchain Developer",
    "Quantitative Analyst",
    "Information Security Auditor",
    "Credit Risk Analyst",
    "Underwriting Manager",
    "Fraud Risk Analyst",
    "Collection Manager",
    "Portfolio Risk Manager",
    "Actuarial Analyst",
    "Relationship Manager Corporate Banking",
    "Investment Banking Analyst",
    "Wealth Manager",
    "Trade Finance Specialist",
    "KYC AML Compliance Officer",
    "Regulatory Compliance Manager",
    "Chartered Accountant",
    "Financial Controller",
    "Treasury Manager",
    "Loan Officer",
    "Branch Operations Manager",
    "Internal Auditor",
  ],
  "Healthcare & Pharma": [
    "Clinical Research Associate",
    "Clinical Data Manager",
    "Pharmacovigilance Associate",
    "Drug Safety Physician",
    "Medical Writer",
    "Biostatistician",
    "Formulation Scientist",
    "Analytical R&D Chemist",
    "Quality Assurance Pharma",
    "Quality Control Microbiologist",
    "Regulatory Affairs Specialist",
    "Validation Engineer Pharma",
    "GMP Compliance Officer",
    "Hospital Operations Manager",
    "Medical Officer",
    "Medical Coder",
    "Healthcare Business Analyst",
    "Biomedical Engineer",
    "Lab Operations Manager",
    "Diagnostic Center Manager",
    "Pharma Product Manager",
    "Medical Representative",
    "Telemedicine Coordinator",
    "HealthTech Sales Manager",
  ],
  "Manufacturing & Engineering": [
    "Production Manager",
    "Plant Head",
    "Shift Supervisor Manufacturing",
    "Assembly Line Manager",
    "Lean Manufacturing Engineer",
    "Six Sigma Black Belt",
    "Industrial Engineer",
    "Mechanical Design Engineer",
    "CAD CAM Engineer",
    "Embedded Systems Engineer",
    "Firmware Engineer",
    "Electrical Design Engineer",
    "R&D Engineer Automotive",
    "EV Powertrain Engineer",
    "Robotics Automation Engineer",
    "PLC SCADA Engineer",
    "Quality Assurance Engineer Manufacturing",
    "Quality Control Inspector",
    "Maintenance Manager",
    "Reliability Engineer",
    "EHS Safety Officer",
    "Procurement Manager Manufacturing",
    "Vendor Development Engineer",
    "Material Planner",
    "CNC Programmer",
    "Tool Room Engineer",
  ],
  "E-Commerce & Retail": [
    "Category Manager",
    "Ecommerce Marketplace Manager",
    "Merchandising Manager",
    "Catalog Manager",
    "Brand Manager D2C",
    "Pricing Analyst",
    "Store Operations Manager",
    "Visual Merchandiser",
    "Performance Marketing Manager",
    "Growth Hacker",
    "CRM Retention Manager",
    "Customer Acquisition Manager",
    "Conversion Rate Optimization Specialist",
    "Affiliate Marketing Manager",
    "Dark Store Operations Manager",
    "Warehouse Manager",
    "Inventory Control Manager",
    "Last Mile Operations Lead",
    "Return & Reverse Logistics Manager",
    "Vendor Onboarding Executive",
    "Customer Experience Manager",
    "Retail Area Sales Manager",
  ],
  "SaaS & Cloud": [
    "Enterprise Account Executive",
    "SaaS Sales Manager",
    "Sales Development Representative",
    "Business Development Representative",
    "Inside Sales Manager",
    "Channel Partner Manager",
    "Pre-Sales Solutions Consultant",
    "Solutions Architect",
    "Revenue Operations Manager",
    "Customer Success Manager",
    "Technical Account Manager",
    "Onboarding Specialist",
    "Implementation Consultant",
    "Product Manager SaaS",
    "Associate Product Manager",
    "Product Marketing Manager",
    "UI UX Designer",
    "Product Designer",
    "Technical Writer",
    "Developer Advocate",
    "Support Escalation Engineer",
    "Renewal Manager",
  ],
  "Logistics & Supply Chain": [
    "Supply Chain Manager",
    "Demand Planner",
    "Supply Chain Analyst",
    "Procurement Specialist",
    "Sourcing Manager",
    "Cold Chain Manager",
    "Logistics Coordinator",
    "Freight Forwarding Executive",
    "Export Import Documentation Executive",
    "Customs Clearance Officer",
    "Fleet Operations Manager",
    "Transport Manager",
    "Route Optimization Analyst",
    "Warehouse Operations Manager",
    "3PL Operations Manager",
    "Inventory Planner",
    "Dispatch Supervisor",
    "Hub Manager",
    "Material Handling Engineer",
    "Vendor Logistics Manager",
  ],
  "Digital Marketing & Media": [
    "Digital Marketing Manager",
    "Performance Marketer",
    "SEO Specialist",
    "SEM PPC Specialist",
    "Media Buyer",
    "Programmatic Ads Specialist",
    "Google Ads Expert",
    "Meta Ads Specialist",
    "Content Strategist",
    "Copywriter",
    "Social Media Manager",
    "Brand Strategist",
    "Influencer Marketing Manager",
    "Community Manager",
    "Public Relations Manager",
    "Creative Director",
    "Graphic Designer",
    "Video Editor",
    "Motion Graphics Designer",
    "UI Designer",
    "Marketing Automation Specialist",
    "Email Marketing Specialist",
  ],
  "EdTech & Education": [
    "Academic Counselor",
    "Senior Academic Counselor",
    "Education Sales Manager",
    "Admission Counselor",
    "B2B Institutional Sales Manager",
    "Corporate Training Sales Executive",
    "Instructional Designer",
    "Curriculum Developer",
    "Subject Matter Expert",
    "Technical Trainer",
    "Soft Skills Trainer",
    "E-Learning Content Developer",
    "Assessment Designer",
    "Video Faculty",
    "Academic Operations Manager",
    "Student Success Manager",
    "Center Head Education",
    "Placement Officer",
    "Program Manager EdTech",
    "Faculty Coordinator",
  ],
  "Real Estate & Construction": [
    "Civil Site Engineer",
    "Senior Civil Engineer",
    "Structural Engineer",
    "Project Manager Construction",
    "Planning Engineer Primavera",
    "Quantity Surveyor",
    "Billing Engineer",
    "MEP Engineer",
    "HVAC Engineer",
    "QA QC Civil Engineer",
    "Safety Officer Construction",
    "Senior Architect",
    "Interior Designer",
    "BIM Modeler",
    "Urban Planner",
    "Landscape Architect",
    "Real Estate Sales Manager",
    "Channel Sales Manager Real Estate",
    "Commercial Leasing Manager",
    "Property Manager",
    "CRM Executive Real Estate",
    "Land Acquisition Manager",
  ],
  "Consulting & Legal": [
    "Management Consultant",
    "Strategy Consultant",
    "Business Transformation Consultant",
    "Process Excellence Manager",
    "PMO Lead",
    "Change Management Consultant",
    "ESG Sustainability Consultant",
    "Statutory Audit Manager",
    "Direct Tax Consultant",
    "GST Indirect Tax Specialist",
    "Transfer Pricing Analyst",
    "Valuation Analyst",
    "M&A Advisory Analyst",
    "Forensic Auditor",
    "Corporate Legal Counsel",
    "Contract Management Specialist",
    "Company Secretary",
    "Intellectual Property Lawyer",
    "Legal Compliance Specialist",
    "Litigation Associate",
  ],
  "Telecom & Semiconductors": [
    "VLSI Design Engineer",
    "Physical Design Engineer",
    "RTL Verification Engineer",
    "DFT Engineer",
    "Analog Layout Engineer",
    "FPGA Engineer",
    "Hardware Design Engineer",
    "PCB Design Engineer",
    "RF Planning Engineer",
    "5G Network Engineer",
    "Telecom Core Engineer",
    "Optical Fiber Network Engineer",
    "NOC Engineer",
    "Field Maintenance Engineer Telecom",
    "VoIP Engineer",
    "IoT Solutions Engineer",
    "Embedded Linux Developer",
    "Testing & Validation Engineer Electronics",
    "Telecom Project Manager",
    "Enterprise Telecom Sales Manager",
  ],
  "Energy & Renewables": [
    "Solar Design Engineer",
    "Solar Project Manager",
    "Solar Sales Consultant",
    "Wind Energy Engineer",
    "EV Charging Infrastructure Manager",
    "Battery Management Systems Engineer",
    "Energy Auditor",
    "Electrical Substation Engineer",
    "O&M Engineer Solar Plant",
    "SCADA Engineer Power",
    "Grid Integration Engineer",
    "Carbon Credit Analyst",
    "Sustainability Manager",
    "HSE Manager Energy",
    "EPC Project Coordinator",
    "Procurement Lead Renewables",
    "Site Supervisor Electrical",
    "Utility Sales Manager",
  ],
  "Corporate & Operations": [
    "HR Business Partner",
    "Talent Acquisition Specialist",
    "HR Operations Executive",
    "Payroll Specialist",
    "Compensation & Benefits Manager",
    "Learning & Development Manager",
    "Employee Relations Manager",
    "HRIS Analyst",
    "Operations Manager",
    "Executive Assistant",
    "Facilities Manager",
    "Administration Manager",
    "Accounts Payable Executive",
    "Accounts Receivable Specialist",
    "MIS Analyst",
    "Business Operations Analyst",
    "Office Manager",
    "General Manager Operations",
    "Chief of Staff",
    "Vendor Management Specialist",
  ],
};

export const DOMAIN_EXPANSION_KEYS = Object.keys(DOMAIN_ROLE_EXPANSIONS);

const FUZZY_DOMAIN_MAP: Array<{ pattern: RegExp; key: string }> = [
  { pattern: /\b(it|software|developer|coding|web|app)\b/i, key: "IT & Software" },
  { pattern: /\b(fintech|bfsi|bank|finance|insurance|audit|loan)\b/i, key: "FinTech & Banking" },
  { pattern: /\b(health|pharma|hospital|clinic|medical|biotech)\b/i, key: "Healthcare & Pharma" },
  { pattern: /\b(manufactur|auto(motive)?|engineer|plant|cnc|mechanical|industrial)\b/i, key: "Manufacturing & Engineering" },
  { pattern: /\b(e-?commerce|retail|d2c|merchandis|store|fmcg)\b/i, key: "E-Commerce & Retail" },
  { pattern: /\b(saas|cloud|b2b\s*sales|customer\s*success|product\s*manager)\b/i, key: "SaaS & Cloud" },
  { pattern: /\b(logistics|supply\s*chain|warehouse|freight|3pl|fleet|customs)\b/i, key: "Logistics & Supply Chain" },
  { pattern: /\b(digital\s*marketing|seo|sem|media|ads|creative|social\s*media)\b/i, key: "Digital Marketing & Media" },
  { pattern: /\b(edtech|education|academic|curriculum|training|faculty)\b/i, key: "EdTech & Education" },
  { pattern: /\b(real\s*estate|construct|civil|architect|bim|infra|leasing)\b/i, key: "Real Estate & Construction" },
  { pattern: /\b(consult|legal|tax|gst|counsel|company\s*secretary|compliance)\b/i, key: "Consulting & Legal" },
  { pattern: /\b(telecom|semiconductor|vlsi|5g|rf|pcb|fpga|iot|rtl)\b/i, key: "Telecom & Semiconductors" },
  { pattern: /\b(energy|renew|solar|wind|ev\s*charging|battery|utilities|grid)\b/i, key: "Energy & Renewables" },
  { pattern: /\b(corporate|operations|hr|admin|payroll|facilities|other)\b/i, key: "Corporate & Operations" },
];

/**
 * Resolves any raw domain label or shorthand cleanly to one of the 14 keys in DOMAIN_ROLE_EXPANSIONS.
 */
export function resolveExpansionDomainKey(raw?: string | null): string {
  if (!raw || !raw.trim()) return "IT & Software";
  const trimmed = raw.trim();

  const exact = DOMAIN_EXPANSION_KEYS.find(
    (k) => k.toLowerCase() === trimmed.toLowerCase()
  );
  if (exact) return exact;

  for (const rule of FUZZY_DOMAIN_MAP) {
    if (rule.pattern.test(trimmed)) return rule.key;
  }
  return "IT & Software";
}

function shuffleStrings(items: string[]): string[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function chunkIntoBooleanOr(roles: string[], groupSize = 4): string[] {
  const groups: string[] = [];
  for (let i = 0; i < roles.length; i += groupSize) {
    const slice = roles
      .slice(i, i + groupSize)
      .map((r) => `"${r.replace(/"/g, "")}"`);
    if (slice.length > 0) {
      groups.push(`(${slice.join(" OR ")})`);
    }
  }
  return groups;
}

export interface PortalQueryPlan {
  domainKey: string;
  usedExplicitRoles: boolean;
  individualRoles: string[];
  linkedinBooleanQueries: string[];
  remainingRolesCount: number;
}

/**
 * Deterministic zero-token role rotation & Boolean OR grouping builder.
 * - If explicitRoles are supplied, uses them untouched.
 * - Otherwise randomly shuffles unused roles from the domain's pool (excluding `excludeRoles`)
 *   and samples `sampleSize` (default 8) distinct roles, grouping them into Boolean OR queries
 *   of 4 roles each for LinkedIn / Naukri.
 */
export function buildPortalQueries(params: {
  industryDomain?: string | null;
  explicitRoles?: string[];
  sampleSize?: number;
  excludeRoles?: string[];
}): PortalQueryPlan {
  const domainKey = resolveExpansionDomainKey(params.industryDomain);
  const fullRolePool =
    DOMAIN_ROLE_EXPANSIONS[domainKey] ?? DOMAIN_ROLE_EXPANSIONS["IT & Software"];

  const cleanedExplicit = Array.from(
    new Set(
      (params.explicitRoles ?? [])
        .map((r) => r.trim())
        .filter(
          (r) =>
            Boolean(r) &&
            r.toLowerCase() !== domainKey.toLowerCase() &&
            r.toLowerCase() !== (params.industryDomain ?? "").trim().toLowerCase()
        )
    )
  );

  if (cleanedExplicit.length > 0) {
    return {
      domainKey,
      usedExplicitRoles: true,
      individualRoles: cleanedExplicit,
      linkedinBooleanQueries: chunkIntoBooleanOr(cleanedExplicit, 4),
      remainingRolesCount: 0,
    };
  }

  const excludedSet = new Set(
    (params.excludeRoles ?? []).map((r) => r.toLowerCase().trim())
  );
  const availablePool = fullRolePool.filter(
    (r) => !excludedSet.has(r.toLowerCase().trim())
  );

  if (availablePool.length === 0) {
    return {
      domainKey,
      usedExplicitRoles: false,
      individualRoles: [],
      linkedinBooleanQueries: [],
      remainingRolesCount: 0,
    };
  }

  const size = Math.max(1, Math.min(params.sampleSize ?? 8, availablePool.length));
  const sampled = shuffleStrings(availablePool).slice(0, size);

  return {
    domainKey,
    usedExplicitRoles: false,
    individualRoles: sampled,
    linkedinBooleanQueries: chunkIntoBooleanOr(sampled, 4),
    remainingRolesCount: Math.max(0, availablePool.length - sampled.length),
  };
}
