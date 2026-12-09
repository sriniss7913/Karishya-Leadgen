export type UserRole = "admin" | "super_user" | "user";

export interface PublicUserDTO {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_approved: boolean;
  is_active: boolean;
  daily_api_limit: number;
  api_calls_today: number;
  remaining_credits: number | null;
  api_usage_reset_date: string;
  created_at: string;
}
