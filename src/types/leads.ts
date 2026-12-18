export type LeadStatus =
  | "NEW"
  | "CONTACTED"
  | "QUALIFIED"
  | "CONVERTED_TO_CLIENT"
  | "REJECTED";

export type DateFilterType =
  | "PAST_24H"
  | "PAST_3D"
  | "PAST_7D"
  | "PAST_14D"
  | "PAST_30D"
  | "CUSTOM_RANGE";

export type SearchRunStatus =
  | "QUEUED"
  | "SCRAPING_PORTALS"
  | "AI_FILTERING"
  | "ENRICHING_CONTACTS"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export type PhoneRevealStatus =
  | "NOT_REQUESTED"
  | "PENDING_WEBHOOK"
  | "REVEALED"
  | "UNAVAILABLE";

export type ApifyDeepScanStatus =
  | "PENDING"
  | "SUCCEEDED"
  | "FAILED_OR_EMPTY";

export interface JobSignalDTO {
  id: string;
  companyLeadId: string;
  jobTitle: string;
  location: string;
  portalSource: string;
  jobUrl: string;
  urgencySignals: string;
  postedTimeframe: string | null;
  postedAt: string | null;
  salaryText: string | null;
  jobPosterName: string | null;
  jobPosterProfileUrl: string | null;
  discoveredAt: string;
}

export interface DecisionMakerDTO {
  id: string;
  companyLeadId: string;
  fullName: string;
  designation: string;
  email: string | null;
  emailStatus: string | null;
  phoneOrWhatsapp: string | null;
  phoneRevealStatus: PhoneRevealStatus;
  phoneSource: string | null;
  linkedinProfileUrl: string | null;
  apolloPersonId: string | null;
  confidenceNote: string;
  secondaryEmail?: string | null;
  secondaryPhone?: string | null;
  verificationSource?: string | null;
  createdAt: string;
}

export interface LeadUserRefDTO {
  id: string;
  fullName: string;
  email: string;
}

export interface OutreachLogDTO {
  id: string;
  companyLeadId: string;
  recipientEmail: string;
  stepNumber: number;
  subject: string;
  body: string;
  status: string;
  errorMessage?: string | null;
  sentByUserId?: string | null;
  sentAt: string;
}

export interface CompanyLeadDTO {
  id: string;
  companyName: string;
  normalizedName: string;
  website: string | null;
  domain: string | null;
  linkedinUrl: string | null;
  industry: string | null;
  industryDomain: string;
  companySize: string | null;
  employeeCount?: number | null;
  companySizeLabel?: string | null;
  isConsultancy: boolean;
  isBlacklisted: boolean;
  leadScore: number;
  status: LeadStatus;
  outreachPitch: string;
  emailsSentCount?: number;
  lastEmailedAt?: string | null;
  secondaryEmail?: string | null;
  secondaryEmailSource?: string | null;
  secondaryPhone?: string | null;
  secondaryPhoneSource?: string | null;
  hunterEmail?: string | null;
  hunterPhone?: string | null;
  serperPhone?: string | null;
  serperEmail?: string | null;
  getProspectPhone?: string | null;
  getProspectEmail?: string | null;
  signalHireRequestId?: string | null;
  lastEnrichedAt: string | null;
  apifyDeepScanStatus: ApifyDeepScanStatus;
  apifyDeepScanError: string | null;
  createdByUserId?: string | null;
  updatedByUserId?: string | null;
  createdByUser?: LeadUserRefDTO | null;
  updatedByUser?: LeadUserRefDTO | null;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  jobSignals: JobSignalDTO[];
  decisionMakers: DecisionMakerDTO[];
  outreachLogs?: OutreachLogDTO[];
}

export interface SearchCampaignDTO {
  id: string;
  name: string;
  industryDomain: string;
  targetRoles: string[];
  locations: string[];
  portals: string[];
  dateFilterType: DateFilterType;
  isActive: boolean;
  lastRunAt: string | null;
  createdAt: string;
}

export type RunLogLevel = "INFO" | "WARN" | "ERROR" | "SUCCESS";
export type RunLogSource =
  | "APIFY"
  | "NORMALIZER"
  | "FILTER"
  | "WEBSITE_MX"
  | "GEMINI_SEARCH"
  | "DB_SAVE";

export interface RunLogEntryDTO {
  timestamp: string;
  level: RunLogLevel;
  source: RunLogSource;
  message: string;
  meta?: Record<string, unknown>;
}

export interface SearchRunDTO {
  id: string;
  campaignId: string | null;
  triggeredByUserId?: string | null;
  industryDomain: string;
  targetRoles: string[];
  locations: string[];
  portals: string[];
  companySizeTiers?: string[];
  excludeConsultancies: boolean;
  jobsPerPortal: number;
  queryHash: string;
  dateFilterType: DateFilterType;
  customStartDate: string | null;
  customEndDate: string | null;
  maxChargeUsd: number;
  status: SearchRunStatus;
  progressPercent: number;
  currentStage?: string;
  statusMessage: string;
  jobsFound: number;
  consultanciesFiltered: number;
  companiesUpserted: number;
  companiesEnriched: number;
  warnings: string[];
  errorMessage: string | null;
  runLogs?: RunLogEntryDTO[];
  s3ArchiveKey?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface KpiStatsDTO {
  totalActive: number;
  newToday: number;
  enrichedContacts: number;
  convertedClients: number;
  blacklistedCount: number;
}
