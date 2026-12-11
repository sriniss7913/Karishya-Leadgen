import { DateFilterType, LeadStatus, Prisma } from "@prisma/client";
import { resolveDateWindow } from "@/lib/dateFilter";
import { getDomainFilterValues } from "@/lib/industryDomains";

export const ALLOWED_POSTED_WITHIN = new Set<DateFilterType>([
  DateFilterType.PAST_24H,
  DateFilterType.PAST_3D,
  DateFilterType.PAST_7D,
  DateFilterType.PAST_14D,
  DateFilterType.PAST_30D,
]);

export const SME_BUCKET_BOUNDS: Record<string, [number, number]> = {
  "1-50": [1, 50],
  "51-200": [51, 200],
  "201-500": [201, 500],
  "501-1000": [501, 1000],
  "1001-3000": [1001, 3000],
};

export interface LeadFilterParams {
  status?: string | null;
  portal?: string | null;
  location?: string | null;
  minScore?: string | number | null;
  search?: string | null;
  blacklisted?: boolean | string | null;
  postedWithin?: string | null;
  industryDomain?: string | null;
  employeeSize?: string | null;
  under3000?: boolean | string | null;
  gmailOnly?: boolean | string | null;
  trashOnly?: boolean;
}

export function buildCompanyLeadWhere(params: LeadFilterParams): {
  where: Prisma.CompanyLeadWhereInput;
  dateCutoff: Date | null;
} {
  const trashOnly = Boolean(params.trashOnly);
  const isBlacklisted =
    params.blacklisted === true || params.blacklisted === "true";

  const andClauses: Prisma.CompanyLeadWhereInput[] = [];
  const where: Prisma.CompanyLeadWhereInput = {
    deletedAt: trashOnly ? { not: null } : null,
    ...(trashOnly ? {} : { isBlacklisted }),
  };

  if (params.industryDomain && params.industryDomain !== "ALL") {
    where.industryDomain = {
      in: getDomainFilterValues(params.industryDomain),
    };
  }

  if (
    params.status &&
    params.status !== "ALL" &&
    Object.values(LeadStatus).includes(params.status as LeadStatus)
  ) {
    where.status = params.status as LeadStatus;
  }

  if (params.minScore !== undefined && params.minScore !== null) {
    const parsed = Number.parseInt(String(params.minScore), 10);
    if (!Number.isNaN(parsed) && parsed > 0) {
      where.leadScore = { gte: parsed };
    }
  }

  const employeeSize = params.employeeSize?.trim();
  const under3000False =
    params.under3000 === false || params.under3000 === "false";

  if (!trashOnly) {
    if (employeeSize && SME_BUCKET_BOUNDS[employeeSize]) {
      const [minEmp, maxEmp] = SME_BUCKET_BOUNDS[employeeSize];
      andClauses.push({
        OR: [
          { companySizeLabel: employeeSize },
          { employeeCount: { gte: minEmp, lte: maxEmp } },
        ],
      });
    } else if (!under3000False) {
      andClauses.push({
        OR: [{ employeeCount: null }, { employeeCount: { lte: 3000 } }],
      });
    }
  }

  if (params.gmailOnly === true || params.gmailOnly === "true") {
    andClauses.push({
      decisionMakers: {
        some: {
          email: { endsWith: "@gmail.com", mode: "insensitive" },
        },
      },
    });
  }

  if (params.search && params.search.trim()) {
    const q = params.search.trim();
    andClauses.push({
      OR: [
        { companyName: { contains: q, mode: "insensitive" } },
        { industry: { contains: q, mode: "insensitive" } },
        { industryDomain: { contains: q, mode: "insensitive" } },
        {
          jobSignals: {
            some: { jobTitle: { contains: q, mode: "insensitive" } },
          },
        },
        {
          decisionMakers: {
            some: { fullName: { contains: q, mode: "insensitive" } },
          },
        },
      ],
    });
  }

  if (andClauses.length > 0) {
    where.AND = andClauses;
  }

  const postedWithin =
    params.postedWithin &&
    ALLOWED_POSTED_WITHIN.has(params.postedWithin as DateFilterType)
      ? (params.postedWithin as DateFilterType)
      : null;

  const dateCutoff = postedWithin
    ? resolveDateWindow(postedWithin).startDate
    : null;

  const signalFilter: Prisma.JobSignalWhereInput = {};
  if (params.portal && params.portal !== "ALL") {
    signalFilter.portalSource = { equals: params.portal, mode: "insensitive" };
  }
  if (params.location && params.location.trim()) {
    signalFilter.location = {
      contains: params.location.trim(),
      mode: "insensitive",
    };
  }
  if (dateCutoff) {
    signalFilter.OR = [
      { postedAt: { gte: dateCutoff } },
      { postedAt: null, discoveredAt: { gte: dateCutoff } },
    ];
  }

  if (Object.keys(signalFilter).length > 0) {
    where.jobSignals = { some: signalFilter };
  }

  return { where, dateCutoff };
}
