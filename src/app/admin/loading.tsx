import { Spinner } from "@/components/ui/Spinner";

export default function AdminLoading() {
  return (
    <div className="flex min-h-40 items-center justify-center">
      <Spinner label="Cargando…" />
    </div>
  );
}
