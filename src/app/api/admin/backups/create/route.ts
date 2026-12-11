import { NextRequest, NextResponse } from "next/server";
import { guardAdmin } from "@/lib/auth";
import { recordActivityLog } from "@/lib/telemetry";
import { createR2Snapshot } from "@/services/backupService";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await guardAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const result = await createR2Snapshot("manual");
    if (result.skipped) {
      return NextResponse.json(
        {
          ok: false,
          skipped: true,
          error:
            "R2 / S3 credentials are not configured. Set S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, and S3_ENDPOINT.",
        },
        { status: 400 }
      );
    }

    await recordActivityLog({
      userId: auth.user.id,
      action: "R2_SNAPSHOT_CREATED",
      details: `${auth.user.email} created manual R2 snapshot ${result.key} (${result.sizeKb} KB).`,
      metadata: {
        key: result.key,
        sizeKb: result.sizeKb,
        counts: result.counts,
      },
    });

    return NextResponse.json({
      ok: true,
      snapshot: result,
    });
  } catch (err) {
    console.error("POST /api/admin/backups/create failed:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to create R2 database snapshot.",
      },
      { status: 500 }
    );
  }
}
