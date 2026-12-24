export function FlowHeader({ step }: { step: number }) {
  const steps = [
    { name: 'Repartidor', short: 'Repart.' }, { name: 'Cliente', short: 'Cliente' },
    { name: 'Surtido', short: 'Surtido' }, { name: 'Llegada', short: 'Llegada' },
    { name: 'Levantamiento', short: 'Captura' },
  ];
  return (
    <section className="mx-auto max-w-3xl rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div>
        <p className="text-sm font-semibold uppercase tracking-wide text-fuchsia-800">Reparto</p>
        <h1 className="mt-1 text-2xl font-bold">Ruta de reparto</h1>
        <p className="mt-2 text-sm text-slate-600">Consulta el surtido antes de iniciar tu visita.</p>
        <ol aria-label="Progreso" className="mt-5 grid grid-cols-5 gap-1 sm:gap-2">
          {steps.map(({ name, short }, index) => (
            <li key={name} aria-label={`${index + 1}. ${name}`} aria-current={step === index + 1 ? 'step' : undefined}
              className={`rounded-lg px-1 py-3 text-center text-[10px] font-semibold sm:px-2 sm:text-sm ${step === index + 1 ? 'bg-fuchsia-800 text-white' : 'bg-slate-100 text-slate-700'}`}>
              <span aria-hidden="true" className="sm:hidden">{index + 1}. {short}</span>
              <span aria-hidden="true" className="hidden sm:inline">{index + 1}. {name}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function Notice({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-red-900">
      <p>{message}</p>
      <button type="button" onClick={onRetry} className="mt-4 min-h-11 rounded-full bg-red-800 px-5 font-semibold text-white">
        Reintentar
      </button>
    </div>
  );
}
