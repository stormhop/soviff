export function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 px-3.5 py-2.5">
      <small>{label}</small>
      <p className="mt-0.5 break-words font-semibold leading-tight">{value}</p>
    </div>
  );
}
