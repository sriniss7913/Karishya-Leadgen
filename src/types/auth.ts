export type UserRole = "admin" | "user";

export interface PublicUserDTO {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_approved: boolean;
  is_active: boolean;
  created_at: string;
}
