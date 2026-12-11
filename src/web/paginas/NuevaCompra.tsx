import { useRef, useState, DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, subir, copiaParaLectura } from '../api';
import { Cabecera, useAccion, useAviso, useDatos } from '../util';

/** Carga de factura (PDF/JPG/PNG o cámara del celular) o compra manual sin documento. */
export default function NuevaCompra() {
  const ir = useNavigate();
  const avisar = useAviso();
  const { ocupado, ejecutar } = useAccion();
  const [encima, setEncima] = useState(false);
  const archivo = useRef<HTMLInputElement>(null);
  const camara = useRef<HTMLInputElement>(null);
  const { datos: conexiones } = useDatos(() => api<{ sistema: string; estado: string }[]>('GET', '/api/conexiones'));
  const lectura = conexiones?.find((c) => c.sistema === 'extraccion');
  const [proveedor, setProveedor] = useState('');

  async function enviar(f: File | undefined) {
    if (!f) return;
    const r = await ejecutar(async () => {
      const lectura = await copiaParaLectura(f);
      return subir<{ id_compra: number; mensaje: string; reutilizada: boolean; duplicados: unknown[] }>('/api/compras/factura', [f], {}, lectura ? [{ campo: 'lectura', archivo: lectura, nombre: 'lectura.jpg' }] : []);
    }).catch(() => undefined);
    if (!r) return;
    avisar(r.mensaje, r.duplicados.length > 0);
    ir(`/compras/${r.id_compra}`);
  }
  function soltar(e: DragEvent) {
    e.preventDefault();
    setEncima(false);
    enviar(e.dataTransfer.files[0]);
  }

  return (
    <>
      <Cabecera ojo="Compras" titulo="Nueva compra" />
      {lectura && lectura.estado === 'no_configurado' && (
        <div className="aviso alerta">
          <strong>Lectura automática pendiente de configuración.</strong> La factura se guardará igualmente y podrá escribir sus datos a mano junto al documento.
        </div>
      )}
      <div className="rejilla k2">
        <div className="tarjeta">
          <h2>Cargar factura</h2>
          <p className="tenue">PDF, JPG o PNG (también fotos tomadas con el celular). El original se guarda en almacenamiento privado; la lectura crea un borrador que usted revisa antes de confirmar.</p>
          <div
            className={`zona-subida ${encima ? 'encima' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setEncima(true);
            }}
            onDragLeave={() => setEncima(false)}
            onDrop={soltar}
          >
            <p style={{ fontFamily: 'var(--serif)', fontSize: '1.2rem' }}>Arrastre aquí la factura</p>
            <div className="acciones" style={{ justifyContent: 'center' }}>
              <button className="primario" disabled={ocupado} onClick={() => archivo.current?.click()}>
                {ocupado ? 'Guardando y leyendo…' : 'Elegir archivo'}
              </button>
              <button disabled={ocupado} onClick={() => camara.current?.click()}>
                Tomar foto con el celular
              </button>
            </div>
            <input ref={archivo} type="file" hidden accept="application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp" onChange={(e) => enviar(e.target.files?.[0])} />
            <input ref={camara} type="file" hidden accept="image/*" capture="environment" onChange={(e) => enviar(e.target.files?.[0])} />
          </div>
          <p className="tenue" style={{ marginTop: 10 }}>
            <small>Si sube el mismo archivo dos veces se abre el borrador existente; si el número de factura o el archivo coinciden con otra compra se le avisará antes de confirmar.</small>
          </p>
        </div>
        <div className="tarjeta">
          <h2>Compra sin documento</h2>
          <p className="tenue">Para registrar una compra a mano (por ejemplo, una compra sin factura).</p>
          <label className="campo">
            <span>Proveedor</span>
            <input value={proveedor} onChange={(e) => setProveedor(e.target.value)} placeholder="Ej.: Medcrystal" />
          </label>
          <div className="acciones">
            <button
              disabled={ocupado}
              onClick={async () => {
                const r = await ejecutar(() => api<{ id_compra: number }>('POST', '/api/compras', { proveedor: proveedor.trim() || null })).catch(() => undefined);
                if (r) ir(`/compras/${r.id_compra}`);
              }}
            >
              Crear compra manual
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
