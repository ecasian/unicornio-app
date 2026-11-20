import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { authApi } from '../../shared/api/auth';
import { SecretInput } from './SecretInput';

export function ActivatePage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [pin, setPin] = useState('');
  const navigate = useNavigate();
  const preview = useQuery({ queryKey: ['auth', 'invitation-preview', token], queryFn: () => authApi.previewInvitation(token), enabled: Boolean(token), retry: false });
  const activate = useMutation({ mutationFn: () => authApi.activateInvitation(token, pin), onSuccess: ({ username }) => navigate('/login', { replace: true, state: { invitedUsername: username } }) });
  return <main className="grid min-h-screen place-items-center bg-slate-50 p-4"><section className="w-full max-w-md space-y-4 rounded-xl border bg-white p-6 shadow-sm">
    <h1 className="text-2xl font-bold">Activar acceso personal</h1>
    {preview.isPending && <p role="status">Comprobando invitación…</p>}
    {preview.error && <p role="alert">{preview.error.message}</p>}
    {preview.data && <><p>Hola, {preview.data.nombre}. Confirma la activación en este celular y establece tu PIN de seis dígitos. Abrir esta página no consume la invitación.</p>
      <form onSubmit={(event) => { event.preventDefault(); activate.mutate(); }} className="space-y-4">
        <SecretInput label="PIN personal (6 dígitos)" pin required value={pin} onChange={setPin} />
        <button type="submit" disabled={!/^\d{6}$/.test(pin) || activate.isPending} className="min-h-11 rounded bg-fuchsia-800 px-4 font-semibold text-white disabled:opacity-50">{activate.isPending ? 'Activando…' : 'Confirmar y autorizar este navegador'}</button>
      </form></>}
    {activate.error && <p role="alert" className="text-red-800">{activate.error.message}</p>}
    <Link to="/login" className="block text-fuchsia-800 underline">Volver al acceso</Link>
  </section></main>;
}
