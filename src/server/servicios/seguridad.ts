import crypto from 'node:crypto';

/** Hash de contraseña con scrypt (parámetros incluidos en el propio hash). */
export function hashContrasena(contrasena: string): string {
  const sal = crypto.randomBytes(16);
  const N = 2 ** 15, r = 8, p = 1;
  const hash = crypto.scryptSync(contrasena.normalize('NFKC'), sal, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${sal.toString('base64')}$${hash.toString('base64')}`;
}

export function verificarContrasena(contrasena: string, guardado: string): boolean {
  const partes = guardado.split('$');
  if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
  const [, N, r, p, sal, hash] = partes;
  const esperado = Buffer.from(hash, 'base64');
  const calculado = crypto.scryptSync(contrasena.normalize('NFKC'), Buffer.from(sal, 'base64'), esperado.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
  });
  return crypto.timingSafeEqual(esperado, calculado);
}

export const tokenAleatorio = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (dato: string | Buffer) => crypto.createHash('sha256').update(dato).digest('hex');

/** Cifrado simétrico AES-256-GCM para tokens OAuth guardados en la base de datos. */
export class Cifrador {
  private clave: Buffer | null;
  constructor(claveBase64: string | undefined) {
    const k = claveBase64 ? Buffer.from(claveBase64, 'base64') : null;
    this.clave = k && k.length === 32 ? k : null;
  }
  get disponible() {
    return this.clave !== null;
  }
  cifrar(texto: string): string {
    if (!this.clave) throw new Error('APP_ENCRYPTION_KEY no está configurada: no se pueden guardar credenciales.');
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.clave, iv);
    const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
    return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), datos.toString('base64')].join('.');
  }
  descifrar(sobre: string): string {
    if (!this.clave) throw new Error('APP_ENCRYPTION_KEY no está configurada.');
    const [v, iv, tag, datos] = sobre.split('.');
    if (v !== 'v1') throw new Error('Formato de cifrado desconocido.');
    const d = crypto.createDecipheriv('aes-256-gcm', this.clave, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(datos, 'base64')), d.final()]).toString('utf8');
  }
}

/** Firma HMAC para enlaces temporales a documentos privados. */
export class FirmadorEnlaces {
  constructor(private secreto: string) {}
  firmar(recurso: string, expiraEpoch: number, usuarioId: number): string {
    return crypto.createHmac('sha256', this.secreto).update(`${recurso}|${expiraEpoch}|${usuarioId}`).digest('base64url');
  }
  verificar(recurso: string, expiraEpoch: number, usuarioId: number, firma: string): boolean {
    if (!Number.isFinite(expiraEpoch) || expiraEpoch < Math.floor(Date.now() / 1000)) return false;
    const esperada = Buffer.from(this.firmar(recurso, expiraEpoch, usuarioId));
    const dada = Buffer.from(firma);
    return esperada.length === dada.length && crypto.timingSafeEqual(esperada, dada);
  }
}

/** Elimina secretos conocidos de textos que van a registros o a la base de datos. */
export function sanearError(texto: string, secretos: (string | undefined)[]): string {
  let t = texto;
  for (const s of secretos) if (s && s.length >= 6) t = t.split(s).join('[oculto]');
  return t.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/g, '$1[oculto]').replace(/(wk_(live|test)_)[A-Za-z0-9]+/g, '$1[oculto]').slice(0, 2000);
}
