import { NextRequest, NextResponse } from "next/server";
import { guardAdmin } from "@/lib/auth";
import { recordActivityLog } from "@/lib/telemetry";
import { restoreR2Snapshot } from "@/services/backupService";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await guardAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  let body: { snapshotKey?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const snapshotKey =
    typeof body.snapshotKey === "string" ? body.snapshotKey.trim() : "";
  if (!snapshotKey) {
    return NextResponse.json(
      { error: "snapshotKey is required." },
      { status: 400 }
    );
  }

  try {
    const result = await restoreR2Snapshot(snapshotKey);

    await recordActivityLog({
      userId: auth.user.id,
      action: "R2_SNAPSHOT_RESTORED",
      details: `${auth.user.email} restored DB from R2 snapshot ${snapshotKey} (pre-restore checkpoint: ${result.preRestoreSnapshotKey}).`,
      metadata: {
        snapshotKey,
        ...result,
      },
    });

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch (err) {
    console.error("POST /api/admin/backups/restore failed:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to restore R2 database snapshot.",
      },
      { status: 500 }
    );
  }
}
