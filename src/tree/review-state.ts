import { relative } from 'node:path';
import { classifyByRules } from '../core/classification/rules';

/** Decisión orientativa de revisión. No es autorización de borrado. */
export type ReviewState = 0 | 1 | 2; // pendiente, autónomo, protegido
export type ReviewOrigin = 0 | 1 | 2 | 3; // pendiente, regla, herencia, excepción
export type ReviewDecision = [ReviewState, ReviewOrigin, string];

const protectedPart = /^(?:src|source|sources|document|photo|foto|picture|personal|private|privado|secrets?|credentials?|backups?|copias?|finanzas|bancos?|contratos?)$/i;
const protectedName = /(?:^|[-_. ])KEEP(?:$|[-_. ])|^\.env(?:\..*)?$|^\.npmrc$|^\.ssh$|^id_(?:rsa|ed25519)|\.(?:pem|key|pfx|p12|sqlite3?|db|kdbx)$/i;

/** Los nombres sensibles de cualquier antepasado también protegen sus hijos. */
export function decideReview(path: string, type: number, parent?: ReviewDecision, rootPath?: string): ReviewDecision {
  if (type !== 0 && type !== 1) return [0, 3, 'Entrada especial o error: revisar'];
  const parts = path.split(/[\\/]/);
  const local = classifyByRules(path);
  const nestedDesktop = rootPath !== undefined && relative(rootPath, path).split(/[\\/]/).some(p => /^(?:desktop|escritorio)$/i.test(p));
  const explicit = nestedDesktop || parts.some(p => protectedPart.test(p) || protectedName.test(p));
  if (explicit || local?.classification === 'USER_DATA') {
    return [2, parent?.[0] === 2 ? 2 : explicit ? 3 : 1, 'Protección local de datos o ruta sensible'];
  }
  if (parent?.[0] === 2) return [2, 2, 'Protección heredada'];
  if (local?.classification === 'SAFE_CACHE') {
    return [1, parent?.[0] === 1 ? 2 : 1, 'Patrón local conocido; no autoriza borrado'];
  }
  if (parent?.[0] === 1) return [1, 2, 'Patrón local heredado; no autoriza borrado'];
  return [0, 0, 'Sin regla concluyente'];
}

/** Prioridad efectiva de una rama, distinta de la decisión propia de su nodo. */
export function effectiveReview(state: ReviewState, pendingChildren: number, protectedChildren: number): ReviewState {
  // Una excepción protegida no convierte la rama caché en una rama segura.
  if (pendingChildren > 0 || (state === 1 && protectedChildren > 0)) return 0;
  return state;
}
