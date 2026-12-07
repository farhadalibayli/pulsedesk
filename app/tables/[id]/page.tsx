/**
 * Table Detail page for one table, e.g. /tables/roulette-03.
 *
 * Because the site is exported as static files, Next.js must know every
 * table id at build time: `generateStaticParams` lists them from the roster.
 */
import { TableDetailPlaceholder } from "@/components/TableDetailPlaceholder";
import { TABLES } from "@/lib/sim/roster";

export function generateStaticParams() {
  return TABLES.map((t) => ({ id: t.id }));
}

export default async function TableDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TableDetailPlaceholder tableId={id} />;
}
