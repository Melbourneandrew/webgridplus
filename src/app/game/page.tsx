import { redirect } from "next/navigation";

interface LegacyGamePageProps {
  searchParams: Promise<{
    mode?: string | string[];
  }>;
}

export default async function LegacyGamePage({ searchParams }: LegacyGamePageProps) {
  const { mode: value } = await searchParams;
  const mode = Array.isArray(value) ? value[0] : value;
  redirect(mode ? `/play?mode=${encodeURIComponent(mode)}` : "/play");
}
