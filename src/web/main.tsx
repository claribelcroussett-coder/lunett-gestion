import { StrictMode, useEffect, useState, FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import './estilos.css';
import { api, ErrorApi } from './api';
import { ProveedorAvisos } from './util';
import Inicio from './paginas/Inicio';
import NuevaCompra from './paginas/NuevaCompra';
import Compras from './paginas/Compras';
import CompraDetalle from './paginas/CompraDetalle';
import Importacion from './paginas/Importacion';
import Productos from './paginas/Productos';
import ProductoDetalle from './paginas/ProductoDetalle';
import Fotos from './paginas/Fotos';
import CatalogoDigital from './paginas/CatalogoDigital';
import Componentes from './paginas/Componentes';
import Inventario from './paginas/Inventario';
import InventarioInicial from './paginas/InventarioInicial';
import Conexiones from './paginas/Conexiones';
import Configuracion from './paginas/Configuracion';

interface Usuario {
  id: number;
  email: string;
  nombre: string;
  version?: string;
}

const MENU: [string, string][] = [
  ['/', 'Inicio'],
  ['/nueva-compra', 'Nueva compra'],
  ['/compras', 'Compras y facturas'],
  ['/productos', 'Productos'],
  ['/fotos', 'Fotos'],
  ['/catalogo-digital', 'Catálogo Digital'],
  ['/componentes', 'Componentes'],
  ['/inventario', 'Inventario y ventas'],
  ['/conexiones', 'Conexiones'],
  ['/configuracion', 'Configuración'],
];

function Login({ alEntrar }: { alEntrar: (u: Usuario) => void }) {
  const [email, setEmail] = useState('');
  const [contrasena, setContrasena] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setError(null);
    try {
      alEntrar(await api<Usuario>('POST', '/api/sesion', { email, contrasena }));
    } catch (err) {
      setError(err instanceof ErrorApi ? err.message : 'No se pudo iniciar sesión.');
    } finally {
      setOcupado(false);
    }
  }
  return (
    <div className="login">
      <form className="tarjeta" onSubmit={enviar}>
        <div className="marca">Lunett</div>
        <div className="marca-sub">Gestión · acceso privado</div>
        <div style={{ display: 'grid', gap: 14 }}>
          <label className="campo">
            <span>Correo</span>
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="campo">
            <span>Contraseña</span>
            <input type="password" autoComplete="current-password" value={contrasena} onChange={(e) => setContrasena(e.target.value)} required />
          </label>
          {error && <div className="aviso bloqueo">{error}</div>}
          <button className="primario" disabled={ocupado}>
            {ocupado ? 'Entrando…' : 'Entrar'}
          </button>
        </div>
      </form>
    </div>
  );
}

function Marco({ usuario, alSalir }: { usuario: Usuario; alSalir: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const loc = useLocation();
  const [cuentas, setCuentas] = useState<{ revision: number; errores: number }>({ revision: 0, errores: 0 });
  useEffect(() => {
    setAbierto(false);
    api('GET', '/api/panel')
      .then((p) => setCuentas({ revision: p.facturas_pendientes_revision, errores: p.errores_sincronizacion }))
      .catch(() => {});
  }, [loc.pathname]);
  const insignia = (ruta: string) => (ruta === '/compras' && cuentas.revision ? cuentas.revision : ruta === '/conexiones' && cuentas.errores ? cuentas.errores : 0);
  return (
    <>
      <div className="barra-movil">
        <div className="marca">Lunett</div>
        <button className="mini" onClick={() => setAbierto(!abierto)} aria-label="Abrir menú">
          Menú
        </button>
      </div>
      <div className="marco">
        <aside className={`lateral ${abierto ? 'abierto' : ''}`}>
          <div className="marca">Lunett</div>
          <div className="marca-sub">Gestión</div>
          <nav className="menu">
            {MENU.map(([ruta, texto]) => (
              <NavLink key={ruta} to={ruta} end={ruta === '/'} className={({ isActive }) => (isActive ? 'activo' : '')}>
                {texto}
                {insignia(ruta) > 0 && <span className="insignia">{insignia(ruta)}</span>}
              </NavLink>
            ))}
          </nav>
          <div className="lateral-pie">
            <div style={{ marginBottom: 8 }}>{usuario.nombre || usuario.email}</div>
            <div className="tenue" style={{ marginBottom: 8, fontSize: '0.75rem' }}>Versión: {usuario.version ?? 'desconocida'}</div>
            <button className="mini" onClick={alSalir}>
              Cerrar sesión
            </button>
          </div>
        </aside>
        <main className="contenido" onClick={() => abierto && setAbierto(false)}>
          <Routes>
            <Route path="/" element={<Inicio />} />
            <Route path="/nueva-compra" element={<NuevaCompra />} />
            <Route path="/compras" element={<Compras />} />
            <Route path="/compras/:id" element={<CompraDetalle />} />
            <Route path="/importaciones/:id" element={<Importacion />} />
            <Route path="/productos" element={<Productos />} />
            <Route path="/catalogo-digital" element={<CatalogoDigital />} />
            <Route path="/productos/:codigo" element={<ProductoDetalle />} />
            <Route path="/fotos" element={<Fotos />} />
            <Route path="/componentes" element={<Componentes />} />
            <Route path="/inventario" element={<Inventario />} />
            <Route path="/inventario/inicial/:id" element={<InventarioInicial />} />
            <Route path="/conexiones" element={<Conexiones />} />
            <Route path="/configuracion" element={<Configuracion />} />
            <Route path="*" element={<div className="vacio">Página no encontrada.</div>} />
          </Routes>
        </main>
      </div>
    </>
  );
}

function Aplicacion() {
  const [usuario, setUsuario] = useState<Usuario | null | undefined>(undefined);
  useEffect(() => {
    api<Usuario>('GET', '/api/sesion')
      .then(setUsuario)
      .catch(() => setUsuario(null));
    const caducada = () => setUsuario(null);
    window.addEventListener('lunett:sesion', caducada);
    return () => window.removeEventListener('lunett:sesion', caducada);
  }, []);
  if (usuario === undefined) return <div className="cargando">Cargando…</div>;
  if (!usuario) return <Login alEntrar={setUsuario} />;
  return (
    <BrowserRouter>
      <Marco
        usuario={usuario}
        alSalir={async () => {
          await api('DELETE', '/api/sesion').catch(() => {});
          setUsuario(null);
        }}
      />
    </BrowserRouter>
  );
}

createRoot(document.getElementById('raiz')!).render(
  <StrictMode>
    <ProveedorAvisos>
      <Aplicacion />
    </ProveedorAvisos>
  </StrictMode>,
);
