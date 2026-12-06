import type { Metadata } from "next";
import { gameModes, parseGameMode } from "@/domain/game/modes";
import { GameShell } from "@/features/game/components/game-shell";

interface PlayPageProps {
  searchParams: Promise<{
    mode?: string | string[];
  }>;
}

export const metadata: Metadata = {
  title: "Play",
};

export default async function PlayPage({ searchParams }: PlayPageProps) {
  return <GameShell defaultMode={parseGameMode((await searchParams).mode)} availableModes={gameModes} />;
}
