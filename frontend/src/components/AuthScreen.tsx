import React, { useState } from 'react'
import { Lock, User, UserPlus } from 'lucide-react'
import { api } from '../api'
import type { AuthStatusResponse, AuthUser } from '../types'

interface Props {
  status: AuthStatusResponse
  onAuthenticated: (user: AuthUser) => void
}

export const AuthScreen: React.FC<Props> = ({ status, onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>(status.has_users ? 'login' : 'register')
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      if (mode === 'login') {
        const res = await api.login(username.trim(), password)
        onAuthenticated(res.user)
      } else {
        const res = await api.register({
          username: username.trim(),
          display_name: displayName.trim() || username.trim(),
          password,
          invite_code: inviteCode.trim(),
        })
        onAuthenticated(res.user)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-black px-4 py-10 text-white">
      <div className="w-full max-w-[390px]">
        {/* Brand Header */}
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#00C805]/15">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M19.5 3.5C14.2 3.8 9.7 6.9 7.3 11.7L5 16.5L6.5 17.5L8.6 13.7C9.6 14.3 10.8 14.5 12 14.3C10.5 16.1 8.4 17.3 6 17.8L4.5 20.5H6.8L8.1 18.2C13.9 17.5 18.8 12.6 19.5 6.8V3.5Z"
                fill="#00C805"
              />
            </svg>
          </div>
          <h1 className="mt-4 text-2xl font-bold tracking-tight text-white">
            {mode === 'login' ? 'Inicia sesión' : status.has_users ? 'Crear nueva cartera' : 'Configura tu primera cartera'}
          </h1>
          <p className="mt-1.5 text-xs text-[#8c939a]">
            {mode === 'login'
              ? 'Accede a tu portafolio privado de inversiones'
              : 'Cada usuario tiene su propia cartera, historial y métricas independientes'}
          </p>
        </div>

        {/* First-time migration notice */}
        {!status.has_users && status.legacy_tx_count > 0 && (
          <div className="mb-5 rounded-md border border-[#00C805]/30 bg-[#00C805]/10 px-4 py-3 text-xs text-[#d4f8d5]">
            Esta primera cuenta protegerá automáticamente las{' '}
            <strong className="text-white">{status.legacy_tx_count}</strong> operaciones ya
            guardadas en este equipo. Después podrás crear otra cuenta separada para ti o tu hermana.
          </div>
        )}

        {/* Auth Card */}
        <div className="rounded-lg border border-[#26292e] bg-[#121417] p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-[#9ba3ab]">
                  Nombre de la cartera
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ej. Cartera de Sofía"
                  className="mt-1.5 h-10 w-full rounded border border-[#26292e] bg-black px-3 text-sm text-white placeholder-[#6c737a] focus:border-[#00C805] focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#9ba3ab]">Usuario</label>
              <div className="relative mt-1.5">
                <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6c737a]" />
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="ej. sofia"
                  autoComplete="username"
                  required
                  className="h-10 w-full rounded border border-[#26292e] bg-black pl-9 pr-3 text-sm text-white placeholder-[#6c737a] focus:border-[#00C805] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#9ba3ab]">Contraseña</label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6c737a]" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo 4 caracteres"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  minLength={4}
                  className="h-10 w-full rounded border border-[#26292e] bg-black pl-9 pr-3 text-sm text-white placeholder-[#6c737a] focus:border-[#00C805] focus:outline-none"
                />
              </div>
            </div>

            {mode === 'register' && status.requires_invite_code && (
              <div>
                <label className="block text-xs font-semibold text-[#9ba3ab]">
                  Código de invitación familiar
                </label>
                <input
                  type="password"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="Código privado para crear cuenta"
                  required
                  className="mt-1.5 h-10 w-full rounded border border-[#26292e] bg-black px-3 text-sm text-white placeholder-[#6c737a] focus:border-[#00C805] focus:outline-none"
                />
              </div>
            )}

            {error && (
              <div className="rounded border border-[#FF5000]/40 bg-[#FF5000]/10 px-3 py-2 text-xs text-[#FF5000]">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#00C805] text-sm font-bold text-black transition hover:opacity-90 disabled:opacity-50"
            >
              {mode === 'register' && <UserPlus className="h-4 w-4" />}
              <span>
                {submitting
                  ? 'Procesando...'
                  : mode === 'login'
                    ? 'Entrar a mi portafolio'
                    : 'Crear cartera y entrar'}
              </span>
            </button>
          </form>

          {status.has_users && (
            <div className="mt-5 border-t border-[#1e2125] pt-4 text-center text-xs text-[#8c939a]">
              {mode === 'login' ? (
                <>
                  ¿Quieres crear otra cartera independiente?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register')
                      setError('')
                    }}
                    className="font-semibold text-[#00C805] hover:underline"
                  >
                    Crear cuenta
                  </button>
                </>
              ) : (
                <>
                  ¿Ya tienes una cuenta?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login')
                      setError('')
                    }}
                    className="font-semibold text-[#00C805] hover:underline"
                  >
                    Iniciar sesión
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
