/** The title and blanks at the size of the sum and the rows. */
export function CashMonthLoading() {
  return (
    <div role="status" aria-label="Cargando el dinero" className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold lg:text-3xl">Dinero</h1>
      <div className="h-40 rounded-card bg-line" />
      <div className="h-96 rounded-card bg-line" />
    </div>
  );
}
