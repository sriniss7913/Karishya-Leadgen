export type LeadStatus =
  | "NEW"
  | "CONTACTED"
  | "QUALIFIED"
  | "CONVERTED_TO_CLIENT"
  | "REJECTED";

export interface JobSignalDTO {
  id: string;
  companyLeadId: string;
  jobTitle: string;
  location: string;
  portalSource: string;
  jobUrl: string;
  urgencySignals: string;
  postedTimeframe: string | null;
  discoveredAt: string;
}

export interface DecisionMakerDTO {
  id: string;
  companyLeadId: string;
  fullName: string;
  designation: string;
  email: string | null;
  phoneOrWhatsapp: string | null;
  linkedinProfileUrl: string | null;
  confidenceNote: string;
  createdAt: string;
}

export interface CompanyLeadDTO {
  id: string;
  companyName: string;
  normalizedName: string;
  website: string | null;
  industry: string | null;
  companySize: string | null;
  isConsultancy: boolean;
  isBlacklisted: boolean;
  leadScore: number;
  status: LeadStatus;
  outreachPitch: string;
  createdAt: string;
  updatedAt: string;
  jobSignals: JobSignalDTO[];
  decisionMakers: DecisionMakerDTO[];
}

export interface SearchCampaignDTO {
  id: string;
  name: string;
  targetRoles: string[];
  locations: string[];
  portals: string[];
  isActive: boolean;
  lastRunAt: string | null;
  createdAt: string;
}

export interface KpiStatsDTO {
  totalActive: number;
  newToday: number;
  enrichedContacts: number;
  convertedClients: number;
  blacklistedCount: number;
}
