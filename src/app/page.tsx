import { gameModes, parseGameMode } from "@/domain/game/modes";
import { GameShell } from "@/features/game/components/game-shell";

interface HomePageProps {
  searchParams: Promise<{
    mode?: string | string[];
  }>;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  return <GameShell defaultMode={parseGameMode((await searchParams).mode)} availableModes={gameModes} />;
}
