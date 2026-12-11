import { NextRequest, NextResponse } from "next/server";
import { guardAdmin } from "@/lib/auth";
import { isS3Configured } from "@/services/s3StorageService";
import { listR2Snapshots } from "@/services/backupService";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await guardAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const snapshots = await listR2Snapshots();
    return NextResponse.json({
      configured: isS3Configured(),
      snapshots,
    });
  } catch (err) {
    console.error("GET /api/admin/backups failed:", err);
    return NextResponse.json(
      { error: "Failed to list R2 database snapshots." },
      { status: 500 }
    );
  }
}
