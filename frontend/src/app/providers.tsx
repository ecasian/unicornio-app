import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AppRouter } from './router';

const queryClient = new QueryClient();

function PantallaConError() {
  return <main className="mx-auto max-w-xl p-6" role="alert">
    <h1 className="text-xl font-semibold">Algo salió mal en esta pantalla</h1>
    <p className="mt-2">Lo que ya se había guardado se conserva. Recarga la página para continuar; si vuelve a pasar, avisa a un administrador.</p>
    <button className="mt-4 min-h-11 rounded bg-slate-900 px-4 py-2 text-white" onClick={() => window.location.reload()}>Recargar</button>
  </main>;
}

/** Las rutas viven en `AppRouter`; este enrutador permite detener la navegación cuando hay una captura sin guardar. */
const router = createBrowserRouter([{ path: '*', element: <AppRouter />, errorElement: <PantallaConError /> }]);

export function AppProviders() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
