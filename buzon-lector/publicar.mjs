// Deja un libro en el buzón del Lector.
// Uso: node publicar.mjs <libro.json> <id-corto>     (id: minúsculas, números y guiones)
// Crea <azar>.bin cifrado e imprime el SQL para Supabase. La llave va SOLO en Supabase: nunca la guardes en el repo.
import {readFileSync, writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {randomBytes, webcrypto} from 'node:crypto';
const [f, id] = process.argv.slice(2);
if (!f || !/^[a-z0-9-]{3,80}$/.test(id || '')) throw new Error('Uso: node publicar.mjs libro.json id-corto');
const d = JSON.parse(readFileSync(f, 'utf8')); if (!d.title || !Array.isArray(d.units)) throw new Error('El JSON necesita title y units');
const k = randomBytes(32), iv = randomBytes(12), n = randomBytes(12).toString('hex') + '.bin';
const key = await webcrypto.subtle.importKey('raw', k, 'AES-GCM', false, ['encrypt']);
const ct = await webcrypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:new TextEncoder().encode(id)}, key, gzipSync(JSON.stringify(d)));
writeFileSync(new URL(n, import.meta.url), Buffer.concat([iv, Buffer.from(ct)]));
const q = s => "'" + s.replace(/'/g, "''") + "'";
console.log(`insert into public.lector_buzon(id, space, titulo, url, llave)
select ${q(id)}, space, ${q(d.title)}, 'https://juancnr25.github.io/Curso.Prep.Henry/buzon-lector/${n}', '${k.toString('hex')}'
from public.lector_spaces order by last_seen desc limit 1
returning id, titulo;`);
