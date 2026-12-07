import { NextRequest, NextResponse } from "next/server";
import { PhoneRevealStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { calculateLeadScore, hasUrgencySignal } from "@/lib/normalize";

export const dynamic = "force-dynamic";

interface ApolloWebhookPerson {
  id?: string;
  phone_numbers?: Array<{
    sanitized_number?: string;
    raw_number?: string;
  }>;
}

interface ApolloWebhookPayload {
  people?: ApolloWebhookPerson[];
  person?: ApolloWebhookPerson;
}

export async function POST(req: NextRequest) {
  let payload: ApolloWebhookPayload;
  try {
    payload = (await req.json()) as ApolloWebhookPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const person = payload.people?.[0] ?? payload.person;
  const decisionMakerId = req.nextUrl.searchParams.get("decisionMakerId");
  const apolloPersonId = person?.id;

  const phone =
    person?.phone_numbers?.[0]?.sanitized_number ||
    person?.phone_numbers?.[0]?.raw_number ||
    null;

  try {
    const targetDm = decisionMakerId
      ? await prisma.decisionMaker.findUnique({ where: { id: decisionMakerId } })
      : apolloPersonId
      ? await prisma.decisionMaker.findUnique({ where: { apolloPersonId } })
      : null;

    if (!targetDm) {
      return NextResponse.json({ received: true, matched: false });
    }

    await prisma.decisionMaker.update({
      where: { id: targetDm.id },
      data: {
        phoneOrWhatsapp: phone ?? targetDm.phoneOrWhatsapp,
        phoneSource: phone ? "APOLLO" : targetDm.phoneSource,
        phoneRevealStatus: phone
          ? PhoneRevealStatus.REVEALED
          : PhoneRevealStatus.UNAVAILABLE,
        apolloPersonId: apolloPersonId ?? targetDm.apolloPersonId,
      },
    });

    if (phone) {
      const lead = await prisma.companyLead.findUnique({
        where: { id: targetDm.companyLeadId },
        include: { jobSignals: true, decisionMakers: true },
      });
      if (lead) {
        const hasUrgency = hasUrgencySignal(
          lead.jobSignals.map((j) => `${j.urgencySignals} ${j.jobTitle}`)
        );
        const hasDirectContact = lead.decisionMakers.some(
          (dm) => Boolean(dm.email?.trim()) || Boolean(dm.phoneOrWhatsapp?.trim())
        );
        await prisma.companyLead.update({
          where: { id: lead.id },
          data: {
            leadScore: calculateLeadScore({
              openRoleCount: lead.jobSignals.length,
              hasUrgency,
              hasDirectContact,
            }),
          },
        });
      }
    }

    return NextResponse.json({
      received: true,
      matched: true,
      decisionMakerId: targetDm.id,
      phoneRevealed: Boolean(phone),
    });
  } catch (err) {
    console.error("POST /api/webhooks/apollo failed:", err);
    return NextResponse.json(
      { error: "Failed to process Apollo webhook." },
      { status: 500 }
    );
  }
}
