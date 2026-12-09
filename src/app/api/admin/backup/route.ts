import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { runDatabaseBackupToS3 } from "@/services/dbBackupCron";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin(req);
    const result = await runDatabaseBackupToS3({
      triggeredBy: admin.email,
      userId: admin.id,
    });

    if (!result.ok && result.error) {
      return NextResponse.json(result, { status: 500 });
    }

    return NextResponse.json(result);
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    return NextResponse.json(
      { error: "Failed to execute S3 backup." },
      { status: 500 }
    );
  }
}
