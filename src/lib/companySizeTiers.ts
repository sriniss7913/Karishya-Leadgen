import {
  isKnownLargeEnterprise,
  parseEmployeeCountAndLabel,
} from "@/lib/normalize";

export type CompanySizeTier =
  | "MICRO"
  | "SMALL"
  | "MEDIUM"
  | "MID_LARGE"
  | "LARGE";

export interface CompanySizeTierSpec {
  id: CompanySizeTier;
  label: string;
  rangeLabel: string;
  minEmployees: number;
  maxEmployees: number | null;
}

export const COMPANY_SIZE_TIER_SPECS: CompanySizeTierSpec[] = [
  {
    id: "MICRO",
    label: "Startup / Micro",
    rangeLabel: "1–50",
    minEmployees: 1,
    maxEmployees: 50,
  },
  {
    id: "SMALL",
    label: "Small",
    rangeLabel: "51–200",
    minEmployees: 51,
    maxEmployees: 200,
  },
  {
    id: "MEDIUM",
    label: "Medium",
    rangeLabel: "201–1,000",
    minEmployees: 201,
    maxEmployees: 1000,
  },
  {
    id: "MID_LARGE",
    label: "Mid-Large",
    rangeLabel: "1,001–3,000",
    minEmployees: 1001,
    maxEmployees: 3000,
  },
  {
    id: "LARGE",
    label: "Large / Enterprise",
    rangeLabel: "3,000+",
    minEmployees: 3001,
    maxEmployees: null,
  },
];

export const DEFAULT_COMPANY_SIZE_TIERS: CompanySizeTier[] = [
  "MICRO",
  "SMALL",
  "MEDIUM",
  "MID_LARGE",
];

const VALID_TIER_SET = new Set<string>(
  COMPANY_SIZE_TIER_SPECS.map((t) => t.id)
);

export function normalizeCompanySizeTiers(raw?: unknown): CompanySizeTier[] {
  if (!Array.isArray(raw)) return [...DEFAULT_COMPANY_SIZE_TIERS];
  const cleaned = Array.from(
    new Set(
      raw
        .map((v) => String(v).trim().toUpperCase())
        .filter((v): v is CompanySizeTier => VALID_TIER_SET.has(v))
    )
  );
  return cleaned.length > 0 ? cleaned : [...DEFAULT_COMPANY_SIZE_TIERS];
}

export function formatCompanySizeTierSummary(tiers?: string[] | null): string {
  const normalized = normalizeCompanySizeTiers(tiers);
  return normalized
    .map((id) => {
      const spec = COMPANY_SIZE_TIER_SPECS.find((s) => s.id === id);
      return spec ? `${spec.label} (${spec.rangeLabel})` : id;
    })
    .join(", ");
}

export function isCompanyAllowedBySizeTiers(params: {
  companyName: string;
  employeeCount?: number | null;
  companySizeLabel?: string | null;
  tiers?: string[] | null;
}): {
  allowed: boolean;
  employeeCount: number | null;
  companySizeLabel: string | null;
  reason?: string;
} {
  const tiers = normalizeCompanySizeTiers(params.tiers);
  const includesLarge = tiers.includes("LARGE");

  const parsed = parseEmployeeCountAndLabel(
    params.employeeCount ?? params.companySizeLabel
  );
  const enterpriseCheck = isKnownLargeEnterprise(
    params.companyName,
    params.employeeCount ?? params.companySizeLabel
  );

  const effectiveCount =
    parsed.employeeCount ?? enterpriseCheck.employeeCount ?? null;
  const effectiveLabel =
    parsed.companySizeLabel ?? enterpriseCheck.companySizeLabel ?? null;

  if (!includesLarge && enterpriseCheck.rejected) {
    return {
      allowed: false,
      employeeCount: effectiveCount,
      companySizeLabel: effectiveLabel,
      reason: `${effectiveCount ?? "3000+"} employees — outside selected tiers`,
    };
  }

  if (effectiveCount !== null && effectiveCount > 0) {
    const matchesAnySelectedTier = tiers.some((tierId) => {
      const spec = COMPANY_SIZE_TIER_SPECS.find((s) => s.id === tierId);
      if (!spec) return false;
      if (effectiveCount < spec.minEmployees) return false;
      if (spec.maxEmployees !== null && effectiveCount > spec.maxEmployees) {
        return false;
      }
      return true;
    });

    if (!matchesAnySelectedTier) {
      return {
        allowed: false,
        employeeCount: effectiveCount,
        companySizeLabel: effectiveLabel,
        reason: `${effectiveCount} employees — outside selected tiers`,
      };
    }
  }

  return {
    allowed: true,
    employeeCount: effectiveCount,
    companySizeLabel: effectiveLabel,
  };
}
