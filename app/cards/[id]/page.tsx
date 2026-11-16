import { notFound } from "next/navigation";
import { DeckView, type DeckTab } from "@/components/cards/deck-view";
import { deckRecord } from "@/src/server";

export const dynamic = "force-dynamic";

/** Fork (Kartice): one deck — a session's or (2026-11-16) a named deck — /cards/<id>?tab=review|all|schedule. */
export default async function DeckPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
	const [{ id }, { tab }] = await Promise.all([params, searchParams]);
	if (!deckRecord(id)) notFound();
	const initialTab: DeckTab = tab === "all" || tab === "schedule" || tab === "mistakes" ? tab : "review";
	return <DeckView key={id} chatId={id} initialTab={initialTab} />;
}
