/**
 * Publicación de la revisión humana en el único visor Tree.
 * El HTML se publica de forma exclusiva y el mapa privado queda en el PC.
 */
import { lstat, mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import type { TreeScanMetadata } from '../core/inventory/tree-types';
import { AI_REVIEW_SCHEMA, type AiReview } from './ai-review';
import { writeNativeTreeHtml } from './tree-html';

async function suggestAvailableHtmlPath(target: string): Promise<string | null> {
  const extension = extname(target) || '.html';
  const stem = basename(target, extname(target));
  for (let number = 2; number <= 99; number++) {
    const proposal = join(dirname(target), stem + '_' + String(number).padStart(2, '0') + extension);
    try { await lstat(proposal); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return proposal;
      throw error;
    }
  }
  return null;
}

async function collisionError(target: string): Promise<Error> {
  const available = await suggestAvailableHtmlPath(target);
  const next = available
    ? 'Repite el comando con --out "' + available + '"'
    : 'Repite el comando con un nombre nuevo en --out.';
  return new Error('Ya existe el archivo de revisión: ' + target + '\n' +
    'No se ha sobrescrito ni modificado. Puedes abrir el HTML existente.\n' +
    next + '\nNo se ha enviado ningún dato a la IA.');
}

export async function saveAiReview(
  review: AiReview,
  metadata: TreeScanMetadata,
  htmlOutput: string,
  privateDirectory = resolve('.ansyswarden', 'tree', 'ai-review'),
): Promise<{ htmlPath: string; privateMapPath: string }> {
  if (review.scanId !== metadata.id) throw new Error('La revisión pertenece a otra captura.');
  const target = resolve(htmlOutput);
  try {
    await lstat(target);
    throw await collisionError(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const mapsDir = resolve(privateDirectory);
  const mapPath = join(mapsDir, review.scanId + '-' + review.previewId + '.private.json');
  await mkdir(mapsDir, { recursive: true });
  await writeFile(mapPath, JSON.stringify({
    schema: AI_REVIEW_SCHEMA, scanId: review.scanId, previewId: review.previewId,
    capturedAt: review.capturedAt, indexDigest: review.indexDigest,
    folders: review.folders.map(f => ({ id: f.id, path: f.path, eligible: f.eligible, profile: f.profile })),
  }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try {
    await writeNativeTreeHtml({ metadata, indexPath: metadata.indexPath, outputPath: target, review });
  } catch (error) {
    await rm(mapPath, { force: true });
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw await collisionError(target);
    throw error;
  }
  return { htmlPath: target, privateMapPath: mapPath };
}
