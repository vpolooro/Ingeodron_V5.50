import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Lock,
  Mail,
  User,
  Eye,
  EyeOff,
  ArrowRight,
  ShieldCheck,
  Building2,
  AlertCircle,
  Boxes,
  FileSpreadsheet,
  Compass,
  Layers,
} from 'lucide-react';
import { IngeodronLogo } from './IngeodronLogo.tsx';
import { AppUser } from '../types.ts';
import { localDataStore } from '../utils/localDataStore.ts';

interface LoginPageProps {
  onLoginSuccess: (user: AppUser) => void;
  initialErrorMessage?: string;
}

export const LoginPage: React.FC<LoginPageProps> = ({
  onLoginSuccess,
  initialErrorMessage = '',
}) => {
  const [username, setUsername] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [rememberSession, setRememberSession] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>(initialErrorMessage);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialErrorMessage) {
      setErrorMessage(initialErrorMessage);
    }
  }, [initialErrorMessage]);

  interface ServerDirectoryAccount {
    id: string;
    isAdmin: boolean;
    clientId?: number;
    title: string;
    subtitle?: string;
    loginIdentifier: string;
    logoUrl?: string;
  }

  const [serverAccounts, setServerAccounts] = useState<ServerDirectoryAccount[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/login-directory')
      .then(async (resp) => {
        if (!resp.ok) return null;
        const payload = await resp.json();
        return Array.isArray(payload?.accounts) ? (payload.accounts as ServerDirectoryAccount[]) : null;
      })
      .then((accounts) => {
        if (!cancelled && accounts) {
          setServerAccounts(accounts);
        }
      })
      .catch(() => {
        // Keep local fallback when backend is unreachable
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load active admin and client accounts from server directory (every account must enter its password manually)
  const quickAccounts = useMemo(() => {
    if (serverAccounts) {
      return serverAccounts.map((acc) => ({
        id: acc.id,
        isAdmin: acc.isAdmin,
        title: acc.title,
        subtitle: acc.isAdmin ? acc.subtitle || 'Acceso global a clientes, usuarios y explotaciones' : '',
        email: acc.loginIdentifier,
        logoUrl: !acc.isAdmin ? acc.logoUrl : undefined,
        accentClass: acc.isAdmin
          ? 'text-amber-400 bg-amber-500/10 border-amber-500/30'
          : acc.clientId === 2
          ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
          : 'text-blue-400 bg-blue-500/10 border-blue-500/30',
      }));
    }

    const users = localDataStore.getUsers().filter((u) => u.active !== false);
    const clients = localDataStore.getClients();

    const sorted = [...users].sort((a, b) => {
      if (a.role === 'admin' && b.role !== 'admin') return -1;
      if (a.role !== 'admin' && b.role === 'admin') return 1;
      return 0;
    });

    return sorted.map((u) => {
      const isAdmin = u.role === 'admin';
      const client = u.clientId ? clients.find((c) => c.id === u.clientId) : undefined;
      const loginIdentifier = (u.username || '').trim() || (u.email || '').trim();
      return {
        id: `user-${u.id}`,
        isAdmin,
        title: isAdmin
          ? u.displayName || 'Administración Técnica INGEODRON'
          : client?.name || u.displayName || loginIdentifier,
        subtitle: isAdmin ? 'Acceso global a clientes, usuarios y explotaciones' : '',
        email: loginIdentifier,
        logoUrl: !isAdmin ? client?.logoUrl : undefined,
        accentClass: isAdmin
          ? 'text-amber-400 bg-amber-500/10 border-amber-500/30'
          : u.clientId === 2
          ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
          : 'text-blue-400 bg-blue-500/10 border-blue-500/30',
      };
    });
  }, [serverAccounts]);

  const submitCredentials = async (userInput: string, passInput: string) => {
    if (!userInput.trim()) {
      setErrorMessage('Introduce tu usuario o correo electrónico.');
      return;
    }
    if (!passInput.trim()) {
      setErrorMessage('Introduce tu contraseña de acceso.');
      return;
    }

    setIsLoading(true);
    setErrorMessage('');

    try {
      let authenticatedUser: AppUser | null = null;
      let sessionToken: string | null = null;

      // 1. Authenticate with backend API for cryptographic session token & client isolation cookie
      try {
        const resp = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ usernameOrEmail: userInput, password: passInput }),
        });
        if (resp.ok) {
          const payload = await resp.json();
          if (payload?.ok && payload?.user) {
            authenticatedUser = payload.user;
            sessionToken = payload.token || null;
          }
        } else if (resp.status === 429) {
          const payload = await resp.json().catch(() => null);
          setErrorMessage(
            payload?.error || 'Demasiados intentos de acceso. Espera unos minutos e inténtalo de nuevo.'
          );
          setIsLoading(false);
          return;
        } else if (resp.status === 401) {
          setErrorMessage('Credenciales incorrectas o cuenta desactivada. Verifica tu usuario o correo y tu contraseña.');
          setIsLoading(false);
          return;
        }
      } catch {
        // Fallback to local data store when server endpoint is unavailable (e.g. offline dev)
      }

      // 2. Fallback to localDataStore if server was offline
      if (!authenticatedUser) {
        authenticatedUser = localDataStore.authenticate(userInput, passInput);
      }

      if (!authenticatedUser) {
        setErrorMessage('Credenciales incorrectas o cuenta desactivada. Verifica tu usuario o correo y tu contraseña.');
        setIsLoading(false);
        return;
      }

      if (sessionToken) {
        localStorage.setItem('ingeodron_token', sessionToken);
      }

      if (rememberSession) {
        localStorage.setItem('ingeodron_session', JSON.stringify(authenticatedUser));
      } else {
        localStorage.removeItem('ingeodron_session');
      }
      onLoginSuccess(authenticatedUser);
    } catch {
      setErrorMessage('No se pudo iniciar sesión en este momento.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitCredentials(username, password);
  };

  const handleSelectAccount = (email: string) => {
    setUsername(email);
    setPassword('');
    setErrorMessage('');
    requestAnimationFrame(() => {
      passwordInputRef.current?.focus();
    });
  };

  return (
    <div className="min-h-screen bg-[#070a10] text-gray-200 flex flex-col justify-center selection:bg-blue-600 selection:text-white relative overflow-x-hidden">

      <div className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8 lg:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-8 lg:gap-12 items-center">
          {/* Left Column: Portal Context & Capabilities */}
          <div className="lg:col-span-6 space-y-4 sm:space-y-6 lg:space-y-8">
            <div className="space-y-3 sm:space-y-5">
              <IngeodronLogo
                size="lg"
                subtitleText="Fotogravimetria con dron"
                containerClassName="justify-center md:justify-start gap-3 sm:gap-5"
                iconClassName="w-14 h-10 sm:w-28 sm:h-[72px]"
                brandSpanClassName="text-2xl sm:text-4xl lg:text-[42px]"
                subtitleClassName="text-[11px] sm:text-sm text-gray-300 font-semibold tracking-wider uppercase mt-0.5 sm:mt-1"
              />

              <div className="space-y-1.5 sm:space-y-3 pt-0.5 sm:pt-2">
                <h2 className="text-xl sm:text-3xl lg:text-4xl font-extrabold text-white tracking-tight leading-snug sm:leading-tight text-balance text-center md:text-left mx-auto md:mx-0 max-w-md md:max-w-none">
                  Portal de Clientes y Control Volumétrico de Explotaciones
                </h2>
                <p className="hidden md:block text-sm sm:text-base text-gray-400 leading-relaxed max-w-xl">
                  Consulta los levantamientos fotogramétricos con dron, revisa la evolución por zona y fecha de vuelo, verifica las densidades y tonelajes de cada acopio y descarga tus informes técnicos oficiales.
                </p>
              </div>
            </div>

            {/* Key engineering modules */}
            <div className="hidden md:grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="hidden md:block glass-panel border border-gray-800 rounded-xl p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-blue-400 font-semibold text-xs uppercase tracking-wider">
                  <Boxes className="w-4 h-4 shrink-0" /> Cubicación por Densidad
                </div>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Control de relleno, desmonte y cálculo directo de toneladas según la densidad específica (t/m³) de cada acopio.
                </p>
              </div>

              <div className="hidden md:block glass-panel border border-gray-800 rounded-xl p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-emerald-400 font-semibold text-xs uppercase tracking-wider">
                  <Layers className="w-4 h-4 shrink-0" /> Histórico Multi-Vuelo
                </div>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Seguimiento jerárquico por explotación, zona, vuelo y acopios individuales con comparativa de campañas.
                </p>
              </div>

              <div className="hidden md:block glass-panel border border-gray-800 rounded-xl p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-amber-400 font-semibold text-xs uppercase tracking-wider">
                  <FileSpreadsheet className="w-4 h-4 shrink-0" /> Entregables Oficiales
                </div>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Descarga directa de informes técnicos PDF multi-fecha, libros Excel detallados, curvas DXF, ortomosaicos y LAZ.
                </p>
              </div>

              <div className="hidden md:block glass-panel border border-gray-800 rounded-xl p-4 space-y-1.5">
                <div className="flex items-center gap-2 text-cyan-400 font-semibold text-xs uppercase tracking-wider">
                  <Compass className="w-4 h-4 shrink-0" /> Georreferenciación Oficial
                </div>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Cartografía en sistema oficial ETRS89 UTM Huso 30N (EPSG:25830) integrada en cada levantamiento.
                </p>
              </div>
            </div>

            <div className="hidden lg:flex pt-2 border-t border-slate-800 flex-wrap items-center justify-between gap-4 text-xs text-gray-400">
              <span className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
                Acceso privado segmentado por explotación y cliente
              </span>
              <span className="code-font text-[11px] text-gray-400">Ver: 7.00</span>
            </div>
          </div>

          {/* Right Column: Client Authentication Form */}
          <div className="lg:col-span-6 min-w-0 space-y-3">
            <div className="glass-panel border border-gray-800 rounded-2xl p-4 sm:p-8 shadow-2xl space-y-4 sm:space-y-6">
              <div className="space-y-1 border-b border-gray-800 pb-3 sm:pb-4">
                <h3 className="text-lg sm:text-xl font-bold text-white">Acceso de Clientes</h3>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Introduce tus credenciales de empresa para acceder a tus canteras y acopios asignados.
                </p>
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="p-3 bg-red-950/70 border border-red-800 text-red-200 rounded-xl text-xs flex items-center gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3.5 sm:space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="login-email" className="text-xs font-semibold text-gray-300 block">
                    Usuario o correo electrónico
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-500">
                      <User className="w-4 h-4" />
                    </div>
                    <input
                      id="login-email"
                      type="text"
                      autoComplete="username"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      required
                      value={username}
                      onChange={(e) => {
                        setUsername(e.target.value);
                        if (errorMessage) setErrorMessage('');
                      }}
                      placeholder="usuario o correo@empresa.es"
                      className="w-full min-h-[44px] bg-[#0b0f17] border border-gray-700 focus:border-blue-500 rounded-xl pl-10 pr-3.5 py-2.5 text-base sm:text-sm text-white placeholder-gray-500 outline-none transition"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="login-password" className="text-xs font-semibold text-gray-300 block">
                    Contraseña
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-500">
                      <Lock className="w-4 h-4" />
                    </div>
                    <input
                      ref={passwordInputRef}
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (errorMessage) setErrorMessage('');
                      }}
                      placeholder="••••••••"
                      className="w-full min-h-[44px] bg-[#0b0f17] border border-gray-700 focus:border-blue-500 rounded-xl pl-10 pr-12 py-2.5 text-base sm:text-sm text-white placeholder-gray-500 outline-none transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      className="absolute inset-y-0 right-0 w-11 flex items-center justify-center text-gray-500 hover:text-gray-300 transition cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-0.5">
                  <label className="inline-flex items-center gap-2.5 min-h-[40px] sm:min-h-0 py-1 sm:py-0 text-xs text-gray-400 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberSession}
                      onChange={(e) => setRememberSession(e.target.checked)}
                      className="w-4 h-4 rounded border-gray-700 bg-[#0b0f17] text-blue-600 focus:ring-blue-500 shrink-0"
                    />
                    <span>Mantener sesión iniciada en este navegador</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full min-h-[48px] sm:min-h-[44px] py-3 sm:py-2.5 px-4 bg-blue-600 hover:bg-blue-500 active:scale-[0.99] text-white font-bold rounded-xl text-sm shadow-lg shadow-blue-600/20 flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
                >
                  {isLoading ? 'Verificando acceso...' : (
                    <>
                      <span>Acceder al Portal</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>

              {/* Account Directory (All users including Admin must enter password) */}
              {quickAccounts.length > 0 && (
                <div className="hidden md:block pt-3.5 sm:pt-4 border-t border-gray-800 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between text-xs gap-0.5 sm:gap-2">
                    <span className="font-semibold text-gray-300">
                      Cuentas registradas ({quickAccounts.length})
                    </span>
                    <span className="text-[11px] text-gray-500">
                      Selecciona una cuenta e introduce su contraseña
                    </span>
                  </div>

                  <div className="space-y-2 max-h-[220px] sm:max-h-[260px] overflow-y-auto pr-1">
                    {quickAccounts.map((acc) => (
                      <div
                        key={acc.id}
                        onClick={() => handleSelectAccount(acc.email)}
                        className="p-2.5 sm:p-3 min-h-[54px] bg-[#0b0f17] hover:bg-gray-800/60 active:bg-gray-800/80 border border-gray-800 hover:border-gray-700 rounded-xl cursor-pointer transition flex items-center justify-between gap-2.5 sm:gap-3"
                      >
                        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                          <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg border shrink-0 flex items-center justify-center overflow-hidden ${acc.accentClass}`}>
                            {acc.isAdmin ? (
                              <ShieldCheck className="w-4 h-4" />
                            ) : acc.logoUrl ? (
                              <img
                                src={acc.logoUrl}
                                alt={acc.title}
                                className="w-full h-full object-contain bg-white/95 p-0.5"
                              />
                            ) : (
                              <Building2 className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] sm:text-xs font-bold text-white truncate">{acc.title}</div>
                            {acc.isAdmin && acc.subtitle && (
                              <div className="text-[11px] text-gray-400 truncate">{acc.subtitle}</div>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectAccount(acc.email);
                          }}
                          className="px-2.5 sm:px-3 py-1.5 min-h-[36px] bg-gray-800 hover:bg-blue-600 text-gray-200 hover:text-white border border-gray-700 hover:border-blue-500 rounded-lg text-[11px] sm:text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Seleccionar
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-gray-800/80 flex items-start gap-2.5 text-xs text-gray-400">
                <Mail className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  Para cambiar las credenciales de acceso, los clientes deben ponerse en contacto con{' '}
                  <a
                    href="mailto:admin@ingeodron.es?subject=Solicitud%20de%20cambio%20de%20credenciales"
                    className="text-blue-400 hover:text-blue-300 font-semibold underline underline-offset-2 transition inline-block py-0.5"
                  >
                    admin@ingeodron.es
                  </a>
                  .
                </p>
              </div>
            </div>

            <div className="flex lg:hidden pt-1 px-1 flex-wrap items-center justify-between gap-2 text-[11px] text-gray-400">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                Acceso privado segmentado por explotación y cliente
              </span>
              <span className="code-font text-[11px] text-gray-400">Ver: 7.00</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
