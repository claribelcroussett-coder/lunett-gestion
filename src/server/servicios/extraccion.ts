import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import type { Config } from '../config.js';

/**
 * Lectura automática de facturas con un proveedor configurable en el servidor.
 * Proveedor implementado: "anthropic" (Claude, entrada PDF/imagen, salida JSON estructurada).
 * La extracción solo crea un BORRADOR: confirmar la compra siempre requiere revisión.
 */

const Importe = z.string().nullable().describe('Importe tal como aparece, con punto decimal, sin símbolo de moneda. null si no aparece o es ilegible.');

export const EsquemaFactura = z.object({
  proveedor: z.string().nullable(),
  fecha: z.string().nullable().describe('Fecha de la factura en formato AAAA-MM-DD. null si no aparece o no es legible con certeza.'),
  numero_factura: z.string().nullable(),
  moneda: z.string().nullable().describe('Código ISO: DOP, USD, EUR... null si no se puede determinar.'),
  subtotal: Importe,
  descuento_general: Importe,
  impuestos: Importe,
  impuesto_pct: z.string().nullable(),
  impuestos_incluidos_en_precios: z.enum(['si', 'no', 'no_se_sabe']).describe('Si los precios unitarios ya incluyen el impuesto según el documento.'),
  envio: Importe,
  total: Importe,
  lineas: z.array(
    z.object({
      referencia: z.string().nullable().describe('Código o referencia del proveedor para el artículo.'),
      descripcion: z.string().nullable(),
      cantidad: z.string().nullable(),
      unidad: z.string().nullable().describe('Unidad de venta de la factura (unidad, par, docena...). null si no se indica.'),
      costo_unitario: Importe,
      descuento_pct: z.string().nullable(),
      importe_linea: Importe,
      campos_inciertos: z.array(z.string()).describe('Nombres de los campos de esta línea que son dudosos, tapados o parcialmente legibles.'),
    }),
  ),
  campos_inciertos: z.array(z.string()).describe('Campos de la cabecera dudosos o parcialmente legibles.'),
  observaciones: z.array(z.string()).describe('Notas breves en español sobre problemas de lectura.'),
});
export type FacturaExtraida = z.infer<typeof EsquemaFactura>;

const INSTRUCCIONES = `Eres un asistente de captura de facturas de compra para un negocio de joyería en República Dominicana.
Extrae los datos del documento adjunto.
Reglas estrictas:
- No inventes ni completes valores. Si un dato no aparece, está tapado o es ilegible, devuelve null y nombra el campo en campos_inciertos.
- Si un valor se lee pero con duda (dígitos borrosos, deducido de otro dato), devuélvelo y nómbralo en campos_inciertos.
- No calcules valores que no estén impresos; no conviertas monedas; no apliques descuentos ni impuestos.
- Distingue el costo unitario del importe total de la línea; copia ambos tal como aparecen.
- Respeta la unidad de la factura: un par de aretes es 1 unidad si así lo factura el proveedor.
- Las fechas numéricas se leen siempre como día/mes/año (03/04/2026 = 3 de abril de 2026). Si el mes está escrito en letras, úsalo. Si la fecha numérica no tiene sentido como día/mes/año (por ejemplo 04/25/2026), devuélvela como null y nombra «fecha» en campos_inciertos.
- Una fecha de sistema, de sesión o de impresión que no sea claramente la fecha de la factura no es la fecha de la factura.
- Escribe los importes con punto decimal y sin separadores de miles.`;

export function extraccionConfigurada(c: Config): boolean {
  return c.extraccion.proveedor === 'anthropic' && !!c.extraccion.apiKey;
}

export type ResultadoExtraccion =
  | { estado: 'completada'; datos: FacturaExtraida; modelo: string }
  | { estado: 'pendiente_configuracion' }
  | { estado: 'fallida'; error: string };

export type Extractor = (buf: Buffer, mime: string) => Promise<ResultadoExtraccion>;

export function crearExtractor(c: Config): Extractor {
  if (!extraccionConfigurada(c)) return async () => ({ estado: 'pendiente_configuracion' });
  const cliente = new Anthropic({ apiKey: c.extraccion.apiKey, maxRetries: 2, timeout: 120_000 });
  return async (buf, mime) => {
    // El servicio acepta imágenes de hasta 5 MB (codificadas). La aplicación reduce las fotos grandes antes de enviarlas.
    if (mime.startsWith('image/') && Math.ceil(buf.length / 3) * 4 > 5 * 1024 * 1024)
      return { estado: 'fallida', error: 'La foto es demasiado pesada para la lectura (más de 5 MB). Vuelva a subirla desde la aplicación actualizada o use una foto de menor resolución.' };
    const datos = buf.toString('base64');
    const adjunto: Anthropic.Beta.BetaContentBlockParam =
      mime === 'application/pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: datos } }
        : { type: 'image', source: { type: 'base64', media_type: mime as 'image/jpeg' | 'image/png' | 'image/webp', data: datos } };
    try {
      const resp = await cliente.beta.messages.parse({
        model: c.extraccion.modelo,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium', format: betaZodOutputFormat(EsquemaFactura) },
        system: INSTRUCCIONES,
        messages: [{ role: 'user', content: [adjunto, { type: 'text', text: 'Extrae los datos de esta factura según el esquema.' }] }],
      });
      if (resp.stop_reason === 'refusal') return { estado: 'fallida', error: 'El servicio de lectura rechazó el documento. Use la entrada manual.' };
      if (resp.stop_reason === 'max_tokens') return { estado: 'fallida', error: 'La factura es demasiado extensa para leerla de una vez. Use la entrada manual.' };
      if (!resp.parsed_output) return { estado: 'fallida', error: 'No se obtuvo una respuesta legible del servicio de lectura.' };
      return { estado: 'completada', datos: resp.parsed_output, modelo: resp.model };
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) return { estado: 'fallida', error: 'La credencial del servicio de lectura no es válida.' };
      if (e instanceof Anthropic.RateLimitError) return { estado: 'fallida', error: 'Servicio de lectura saturado: intente de nuevo en unos minutos.' };
      if (e instanceof Anthropic.BadRequestError) return { estado: 'fallida', error: 'El servicio de lectura no pudo procesar el archivo.' };
      if (e instanceof Anthropic.APIError) return { estado: 'fallida', error: `Error del servicio de lectura (${e.status ?? 'red'}).` };
      return { estado: 'fallida', error: 'No se pudo contactar con el servicio de lectura.' };
    }
  };
}
