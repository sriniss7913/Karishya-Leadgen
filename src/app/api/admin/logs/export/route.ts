import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

const VALID_LEVELS = new Set(["INFO", "WARN", "ERROR"]);

function csvCell(value: unknown): string {
  const str = value == null ? "" : String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);

    const sp = req.nextUrl.searchParams;
    const levelParam = sp.get("level")?.toUpperCase();
    const sourceParam = sp.get("source")?.trim();
    const searchParam = sp.get("search")?.trim();
    const formatParam = (sp.get("format") || "csv").toLowerCase();

    const where: Prisma.AppLogWhereInput = {};
    if (levelParam && levelParam !== "ALL" && VALID_LEVELS.has(levelParam)) {
      where.level = levelParam;
    }
    if (sourceParam && sourceParam !== "ALL") {
      where.source = sourceParam;
    }
    if (searchParam) {
      where.OR = [
        { message: { contains: searchParam, mode: "insensitive" } },
        { source: { contains: searchParam, mode: "insensitive" } },
      ];
    }

    const logs = await prisma.appLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 2000,
    });

    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

    if (formatParam === "json") {
      const payload = JSON.stringify(
        logs.map((l) => ({
          id: l.id,
          created_at: l.createdAt.toISOString(),
          level: l.level,
          source: l.source,
          message: l.message,
          metadata: l.metadata,
        })),
        null,
        2
      );
      return new NextResponse(payload, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="karishya-logs-${stamp}.json"`,
        },
      });
    }

    if (formatParam === "txt" || formatParam === "log") {
      const lines = logs.map((l) => {
        const meta = l.metadata ? ` | ${JSON.stringify(l.metadata)}` : "";
        return `${l.createdAt.toISOString()} [${l.level}] [${l.source}] ${l.message}${meta}`;
      });
      return new NextResponse(lines.join("\n"), {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="karishya-logs-${stamp}.log"`,
        },
      });
    }

    // Default: CSV
    const header = ["id", "created_at", "level", "source", "message", "metadata"].join(",");
    const rows = logs.map((l) =>
      [
        csvCell(l.id),
        csvCell(l.createdAt.toISOString()),
        csvCell(l.level),
        csvCell(l.source),
        csvCell(l.message),
        csvCell(l.metadata ? JSON.stringify(l.metadata) : ""),
      ].join(",")
    );

    return new NextResponse([header, ...rows].join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="karishya-logs-${stamp}.csv"`,
      },
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("GET /api/admin/logs/export failed:", err);
    return NextResponse.json(
      { error: "Failed to export application logs." },
      { status: 500 }
    );
  }
}
