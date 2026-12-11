import { createReadStream, createWriteStream } from 'node:fs';
import { access, link, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { createHash, randomUUID, type Hash } from 'node:crypto';
import { decideReview, type ReviewDecision } from './review-state';
import type { AiReview } from './ai-review';
import { finished } from 'node:stream/promises';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { dirname, resolve } from 'node:path';
import type { TreeIndexRecord, TreeScanMetadata } from './native-tree-scanner';
import { ALLOCATION_SCHEMA, defaultAllocationPath, type AllocatedFileRecord, type AllocationSummary } from './tree-allocation';
import { defaultActivityPath, TREE_ACTIVITY_SCHEMA, type ActivityReport } from './tree-activity';

interface TreeHtmlOptions {
  indexPath: string;
  outputPath: string;
  metadata: TreeScanMetadata;
  allocationPath?: string;
  review?: AiReview;
}

// Tuplas compactas [padre, tipo, nombre, bytes, mtime, ocupado, birthtime, atime].
// El navegador solo crea elementos DOM para las filas visibles (paginadas).
// El HTML es autónomo: abre directamente con file:// sin servidor ni CDN.
export async function writeNativeTreeHtml(options: TreeHtmlOptions): Promise<string> {
  const indexPath = resolve(options.indexPath);
  const outputPath = resolve(options.outputPath);
  await mkdir(dirname(outputPath), { recursive: true });

  // Las mediciones se guardan fuera del índice original.
  const allocationPath = resolve(options.allocationPath ?? defaultAllocationPath(options.metadata));
  const allocations = new Map<string, number | null>();
  let allocationSummary: AllocationSummary | null = null;
  try {
    await access(allocationPath);
    let validHeader = false;
    await readIndex(allocationPath, record => {
      const value = record as unknown as AllocatedFileRecord | AllocationSummary |
        { record: 'header'; schema: string; sourceScanId: string };
      if (value.record === 'header') {
        validHeader = value.schema === ALLOCATION_SCHEMA &&
          value.sourceScanId === options.metadata.id;
        if (!validHeader) throw new Error('Las mediciones pertenecen a otro escaneo.');
      }
      if (!validHeader) return;
      if (value.record === 'file') allocations.set(value.path, value.allocatedBytes);
      if (value.record === 'summary') allocationSummary = value;
    });
    if (!allocationSummary || (allocationSummary as AllocationSummary).sourceScanId !== options.metadata.id ||
        allocations.size !== options.metadata.files) {
      throw new Error('El archivo de mediciones está incompleto.');
    }
  } catch (error) {
    if (options.allocationPath || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  let activityReport: ActivityReport | null = null;
  const activityPath = defaultActivityPath(options.metadata);
  try {
    const parsed = JSON.parse(await readFile(activityPath, 'utf8')) as ActivityReport;
    if (parsed.schema === TREE_ACTIVITY_SCHEMA && parsed.scanId === options.metadata.id &&
        Array.isArray(parsed.candidates)) {
      activityReport = parsed;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  const summaries = new Map<string, number>();
  const summaryHash = options.review ? createHash('sha256') : undefined;
  await readIndex(indexPath, record => {
    if (record.record === 'directory-summary') summaries.set(record.path, record.sizeBytes);
  }, summaryHash);
  if (summaryHash && summaryHash.digest('hex') !== options.review?.indexDigest) {
    throw new Error('La captura cambió: no se publicará la revisión anterior.');
  }

  // Nunca dejar un HTML incompleto como si estuviera listo.
  const tempPath = outputPath + '.tmp-' + randomUUID();
  const output = createWriteStream(tempPath, { encoding: 'utf8', flags: 'wx', mode: 0o600 });
  const completion = finished(output);
  void completion.catch(() => undefined);
  const write = async (text: string): Promise<void> => {
    if (!output.write(text)) await once(output, 'drain');
  };

  try {
    await write(String.raw`<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; object-src 'none'; form-action 'none'">
<title>AnSysWarden · Tree</title>
<style>
:root{color-scheme:dark;--bg:#171717;--panel:#151515;--line:#303030;--text:#f3f3f3;--muted:#aaa;--bar:#555;--bar0:#686868;--link:#8ec5ff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{position:sticky;top:0;z-index:5;background:var(--panel);border-bottom:1px solid var(--line);padding:14px 18px}
.title{font-size:19px;font-weight:700}.meta,.summary{display:flex;gap:14px;flex-wrap:wrap;color:var(--muted)}.meta{margin-top:4px}
.summary{padding:9px 18px;background:#1b1b1b;border-bottom:1px solid var(--line)}.summary strong{color:var(--text)}
.toolbar{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.toolbar input,.toolbar select,.toolbar button{background:#222;color:var(--text);border:1px solid #3b3b3b;border-radius:5px;padding:7px 9px}
.toolbar input{min-width:280px;flex:1}.toolbar button{cursor:pointer}.unit-label{align-self:center;color:var(--muted)}.toolbar button:hover{border-color:#777}
.tree{width:100%;max-width:100%;overflow-x:auto;overflow-y:auto;--tree-min-width:1990px;--tree-columns:minmax(340px,1fr) 145px 190px 165px 170px 160px 190px 100px 180px 130px 80px}
.columns-header{display:grid;grid-template-columns:var(--tree-columns);min-width:var(--tree-min-width);padding:6px 12px;color:var(--muted);font-size:12px;background:#202020;gap:0}
.columns-header{position:sticky;top:0;z-index:4}
main{min-height:0;flex:1;overflow:hidden}body{display:flex;flex-direction:column;height:100dvh}.tree{height:100%}header,.summary,.legend,.foot{flex-shrink:0}
.columns-header button{background:transparent;color:inherit;border:0;text-align:right;padding:4px 10px 4px 2px;cursor:pointer;font:inherit;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.columns-header button:first-child{text-align:left}.columns-header button[aria-pressed="true"]{color:#f1cc87;background:#363024}
.review-toolbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px}.review-toolbar button,.filter-panel button{background:#242424;color:var(--text);border:1px solid #444;border-radius:4px;padding:6px 9px;cursor:pointer}.review-toolbar button[aria-pressed="true"]{outline:2px solid #aaa}.review-toolbar button:disabled{opacity:.5;cursor:default}
.review-cell,.origin-cell,.ai-cell{font-size:12px;white-space:nowrap;padding:0 6px;text-align:right;overflow:hidden;text-overflow:ellipsis}.ai-cell{text-align:center}.state-protected{color:#adc3d9}.state-pending{color:var(--warn)}.state-autonomous{color:var(--ok)}.context-row{opacity:.7}.review-note{color:var(--muted);font-size:12px}.filter-panel{position:fixed;z-index:20;background:#242424;border:1px solid #666;padding:12px;border-radius:6px;max-width:min(360px,95vw);max-height:70vh;overflow:auto;box-shadow:0 5px 20px #0008}.filter-panel label{display:block;margin:7px 0}.filter-panel input,.filter-panel select{width:100%;padding:5px;color:var(--text);background:#181818;border:1px solid #555}.filter-panel input[type=checkbox]{width:auto}.filter-panel[hidden],.review-toolbar[hidden]{display:none}.review-json{white-space:pre-wrap;max-height:55vh;overflow:auto;color:var(--text);font-size:12px}.review-dialog{background:#222;color:var(--text);border:1px solid #777;max-width:90vw;width:850px}.review-dialog button{margin:8px}.ai-cell input{accent-color:#8ec5ff}
#rows{min-width:var(--tree-min-width)}
.row{position:relative;display:flex;align-items:center;min-height:28px;white-space:nowrap;min-width:var(--tree-min-width)}
.row{--row-bg:var(--bg);background:var(--row-bg)}
.row:hover{--row-bg:#262626}
.share-cell{display:flex;align-items:center;gap:8px;padding:0 8px;min-width:0;font-size:12px;font-variant-numeric:tabular-nums}.share-track{height:10px;background:#303030;border-radius:3px;flex:1;min-width:0;overflow:hidden}.share-fill{display:block;height:100%;background:#82aaca;border-radius:3px}.share-value{min-width:54px;text-align:right;white-space:nowrap;color:#c9d1da}.share-cell.unknown{color:var(--muted);justify-content:flex-end}
.content{position:relative;z-index:2;display:grid;grid-template-columns:var(--tree-columns);align-items:center;width:100%;min-width:var(--tree-min-width);padding:3px 12px;gap:0}.treecell{display:flex;align-items:center;min-width:0;overflow:hidden}
.toggle{width:18px;border:0;background:transparent;color:#ddd;cursor:pointer;padding:0;font-size:15px;line-height:1;flex-shrink:0}
.toggle.empty{visibility:hidden}.icon{width:22px;text-align:center;margin-right:4px;flex-shrink:0}
.size{display:block;min-width:0;text-align:right;font-variant-numeric:tabular-nums;font-weight:700;white-space:nowrap;padding-right:12px}.size.size-indented{text-align:left;padding-left:var(--size-offset,0px);padding-right:0}.allocated{font-variant-numeric:tabular-nums;white-space:nowrap;text-align:right;padding-right:12px;font-weight:600;color:#b9d7e6}.allocated.unknown{color:var(--muted)}.modified,.created,.accessed{font-size:12px;color:#b7bcc8;text-align:right;white-space:nowrap;padding-right:12px;font-variant-numeric:tabular-nums;min-width:0}.artifact-label{margin-left:8px;padding:1px 5px;border:1px solid #626b78;border-radius:4px;font-size:11px;white-space:nowrap;color:#d9e1f0}.artifact-label.review{border-color:#ad8b40;color:#f8d18b}.file-count{color:#c9d1da;font-size:12px;white-space:nowrap;margin-left:7px;flex-shrink:0}.file-count.zero{color:var(--muted)}
.name{overflow:hidden;text-overflow:ellipsis;min-width:0}.name-link{color:var(--link);text-decoration:none;overflow:hidden;text-overflow:ellipsis;min-width:0}
.name-link:hover{text-decoration:underline;text-underline-offset:2px}.kind{color:var(--muted);font-size:11px;text-align:right;padding-left:10px}
.error{color:#ff9898}.row.error{--row-bg:#281d1d}.row.error:hover{--row-bg:#322121}
:root{--ok:#9bd7ae;--warn:#f1cc87;--bad:#ff9898;--info:#a9c8e9}
.legend{display:flex;flex-wrap:wrap;align-items:center;gap:16px;padding:8px 18px;border-bottom:1px solid var(--line);background:#1b1b1b;color:#bcbcbc;font-size:12px}
.legend strong{font-weight:600;color:#e5e5e5}.legend .ok{color:var(--ok)}.legend .review{color:var(--warn)}.legend .problem{color:var(--bad)}.legend .neutral{color:var(--info)}
.state-review{color:var(--warn)!important}.state-problem{color:var(--bad)!important}.state-ok{color:var(--ok)!important}
.artifact-label{font-weight:650;letter-spacing:.015em}.artifact-label.review{border-color:#ac8c50;color:var(--warn);background:rgba(172,140,80,.095)}
.artifact-label:not(.review){border-color:#5f7787;color:var(--info);background:rgba(100,140,170,.075)}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;transition:none!important}}
.foot{position:sticky;bottom:0;background:#1c1c1c;border-top:1px solid var(--line);padding:7px 18px;display:flex;align-items:center;gap:12px}
.foot button{background:#303030;color:var(--text);border:1px solid #555;border-radius:4px;padding:5px 12px;cursor:pointer}
#status{color:var(--muted)}.empty-state{padding:30px;text-align:center;color:var(--muted)}

.columns-header button[data-col="name"]{text-align:left}
.columns-header button:first-child:not([data-col="name"]):not([data-col="state"]){text-align:right}
.columns-header button[draggable="true"]{cursor:grab;user-select:none;touch-action:pan-x}
.columns-header button[hidden]{display:none!important}
.columns-header button.drop-before{box-shadow:inset 3px 0 #8ec5ff}
.columns-header button.drop-after{box-shadow:inset -3px 0 #8ec5ff}
.columns-header button.drag-source{opacity:.55}
.columns-header button.pinned-column{background:#292c31}
.content>.pinned-column{background:#1b1b1b}
.row:hover .content>.pinned-column{background:#262626}
.row.error .content>.pinned-column{background:#302323}
.content>[data-col]{min-width:0}
.column-settings-list{display:grid;gap:6px;max-height:48vh;overflow:auto}
.column-settings-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border-bottom:1px solid #444;padding:5px 0}
.column-settings-row strong{flex:1;min-width:130px}
.column-settings-row button,.column-settings-actions button{background:#303030;color:var(--text);border:1px solid #555;border-radius:4px;padding:5px 9px;cursor:pointer;margin:0}
.column-settings-row button:disabled{opacity:.4;cursor:default}
.column-settings-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
#columnSettings{max-height:90vh;overflow:auto}
#columnSettingsStatus{min-height:1.4em}

header{padding:10px 16px}.heading-row{display:flex;align-items:center;justify-content:space-between;gap:12px}.heading-row .title{flex:1}
.toolbar{margin-top:8px}.toolbar input{min-width:160px}.review-toolbar{margin-top:6px}.summary{padding:6px 16px;gap:12px;font-size:12px}
#advancedOptions{max-height:90vh;overflow:auto}#advancedOptions .summary{padding:8px 0;background:transparent}.advanced-grid{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}
.advanced-grid button,.advanced-grid select,.heading-row button{background:#242424;color:var(--text);border:1px solid #444;border-radius:4px;padding:6px 9px;font:inherit;cursor:pointer}
.review-cell{display:block;text-align:left;padding-left:calc(6px + min(var(--decision-indent,0px),var(--decision-indent-limit,0px)))}
.decision-label{display:block;min-width:0;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.columns-header button[data-col="state"]{text-align:left}
.state-context,.state-covered,.state-empty{color:var(--muted)}.state-context{font-weight:500}.state-pending{font-weight:650}
#aiToolbar[hidden],#selectionActions[hidden],#selectVisible[hidden],#aiAvailable[hidden],#reviewDetails[hidden]{display:none!important}
#selectionActions{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
#columnLayoutStatus:empty{display:none}.review-summary{font-size:12px;color:var(--muted)}.review-dialog .legend{padding:10px 0;background:transparent}

.column-header-stack{position:sticky;top:0;z-index:4;min-width:var(--tree-min-width);background:#202020}
.column-header-stack .columns-header{position:relative;top:auto;z-index:1}
.column-groups{display:grid;grid-template-columns:var(--tree-columns);min-width:var(--tree-min-width);padding:0 12px;gap:0;position:relative;z-index:2;background:#202020}
.column-group{padding:5px 8px;font-size:12px;font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.column-group[hidden]{display:none!important}
.column-group-tree{background:#26343d;color:#b4d2e7;overflow:visible}
.column-group-ia{background:#382e48;color:#d5c2ee;text-align:center;box-shadow:inset 1px 0 #74608d}
.column-group-tree span{position:sticky;left:20px}
.columns-header button[data-col="selected"]{background:#30273e;color:#d5c2ee;text-align:center;box-shadow:inset 1px 0 #74608d}
.columns-header button[data-col="selected"][aria-pressed="true"]{background:#363024;color:#f1cc87}
.content>[data-col="selected"]{align-self:stretch;display:flex;align-items:center;justify-content:center;box-shadow:inset 1px 0 #74608d}
.column-settings-group{font-weight:650;font-size:12px;padding:8px 0 2px;color:#b4d2e7}
.column-settings-group.ia{color:#d5c2ee}
</style>
<style id="columnGeometry"></style>
</head>
<body>
<header>
  <div class="heading-row"><div class="title">AnSysWarden · Tree</div><button id="configureColumns" type="button">Columnas ⚙</button><button id="openAdvanced" type="button">Opciones ▾</button></div>
  <div class="toolbar">
    <input id="search" type="search" placeholder="Buscar archivo, carpeta o ruta…" autocomplete="off">
    <button id="clearColumnFilters" type="button">Limpiar filtros</button>
  </div>
  <div class="review-toolbar">
    <button id="reviewPending" type="button" aria-pressed="false">⚠ Revisar <strong id="pendingCount">—</strong></button>
    <button id="reviewAuto" type="button" aria-pressed="false">✓ Autónomo <strong id="autoCount">—</strong></button>
    <button id="reviewAll" type="button" aria-pressed="true">Todo</button>
    <span id="aiAvailable" class="review-summary" hidden></span>
    <span id="columnLayoutStatus" class="review-note" role="status"></span>
  </div>
  <div class="review-toolbar" id="aiToolbar" hidden>
    <button id="selectVisible" type="button" hidden>Seleccionar elegibles de esta página</button>
    <div id="selectionActions" hidden>
      <span id="selectionSummary" role="status"></span>
      <button id="clearSelected" type="button">Desmarcar</button>
      <button id="showReviewJson" type="button" disabled>Revisar JSON</button>
      <button id="downloadReview" type="button" disabled>Exportar selección local</button>
    </div>
    <span id="selectionNotice" class="review-note" aria-live="polite"></span>
  </div>
</header>
<div class="summary">
  <span>Entradas: <strong id="entries"></strong></span>
  <span>Archivos: <strong id="files"></strong></span>
  <span>Carpetas: <strong id="directories"></strong></span>
  <span>Tamaño lógico: <strong id="totalSize"></strong></span>
  <span>Errores: <strong id="errors"></strong></span>
</div>
<main><div class="tree"><div class="column-header-stack"><div class="column-groups" id="columnGroups"><div id="treeColumnGroup" class="column-group column-group-tree"><span>TREE · Inventario local</span></div><div id="iaColumnGroup" class="column-group column-group-ia">IA</div></div><div class="columns-header" id="columnHeaders"><button data-col="name" type="button">Nombre (archivos) ▾</button><button data-col="size" type="button">Tamaño lógico ▾</button><button data-col="share" type="button" title="Porcentaje del tamaño lógico total inventariado">Tamaño relativo (%) ▾</button><button data-col="allocated" type="button">Ocupado en archivos ▾</button><button data-col="modified" type="button">Última modificación ▾</button><button data-col="created" type="button">Creación ▾</button><button data-col="accessed" type="button">Último acceso registrado ▾</button><button data-col="type" type="button">Tipo ▾</button><button data-col="state" type="button">Decisión ▾</button><button data-col="origin" type="button">Origen ▾</button><button data-col="selected" type="button">IA ▾</button></div></div><div id="rows"><div class="empty-state">Preparando árbol…</div></div></div></main>
<div id="columnMenu" class="filter-panel" hidden></div>
<dialog id="advancedOptions" class="review-dialog">
<h2>Opciones y detalles</h2>
<div class="meta"><span id="root"></span><span id="computer"></span><span>Scanner: native</span></div>
<div class="advanced-grid">
    <select id="typeFilter">
      <option value="all">Todo</option><option value="directory">Carpetas</option>
      <option value="file">Archivos</option><option value="symlink">Enlaces</option><option value="error">Errores</option>
    </select>
    <select id="activityFilter" aria-label="Filtrar familias de artefactos">
      <option value="all">Actividad: todas</option>
      <option value="detected">Familias detectadas</option>
      <option value="review">Familias para revisar</option>
    </select>
    <button id="expand3" type="button">Expandir 3 niveles</button>
    <button id="collapse" type="button">Colapsar todo</button>
    <button id="sizeIndent" type="button" aria-pressed="false" title="Alternar entre tamaños alineados e indentados por profundidad">Indentar tamaños: No</button>
    <label for="unitMode" class="unit-label">Unidad</label>
    <select id="unitMode" aria-label="Unidad para los tamaños">
      <option value="binary">Automática (base 1024)</option>
      <option value="decimal">Automática (base 1000)</option>
      <option value="GiB">GiB</option>
      <option value="GB">GB</option>
      <option value="bytes">Bytes</option>
    </select>

</div>
<div class="summary">  <span>GB (decimal): <strong id="decimalTotal"></strong></span>
  <span>GiB (binario): <strong id="binaryTotal"></strong></span>
  <span>Bytes exactos: <strong id="exactTotal"></strong></span>
  <span>Ocupado en archivos medidos: <strong id="allocatedTotal">No disponible (no medido)</strong></span>
  <span>Medición física: <strong id="allocationStatus">No disponible</strong></span>
  <span>Familias detectadas: <strong id="artifactCount">Sin analizar</strong></span>
  <span>Familias con aviso de actividad: <strong id="artifactReview" class="state-review">—</strong></span>
</div>
<div id="reviewDetails" hidden><button id="restoreReview" type="button">Recuperar selección de esta vista</button><input id="restoreFile" type="file" accept=".json,application/json" hidden></div>
<p class="review-note" id="reviewSummary"></p>
<div class="legend" role="note">
<span class="review">⚠ Revisar: unidad de atención</span>
<span class="ok">✓ Autónomo: regla local o herencia</span>
<span>◆ Protegido: conservar</span>
<span>Contiene pendientes: contexto, no otra decisión</span>
<span>Incluido: cubierto por una ficha superior, no aprobado</span>
<span>Vacía: directorio sin entradas en la captura</span>
</div>
<p class="review-note">Ningún estado autoriza borrados. Las barras expresan tamaño lógico relativo al inventario; no sumar padres e hijos. La información corresponde a una captura, no al disco actual.</p>
<button id="closeAdvanced" type="button">Cerrar</button>
</dialog>
<dialog id="columnSettings" class="review-dialog">
<h2>Personalizar columnas</h2>
<p class="review-note">Arrastra las cabeceras para moverlas. Las flechas de este menú permiten hacerlo también con teclado. TREE queda a la izquierda e IA a la derecha. Puedes mover las columnas dentro de su bloque. Las columnas TREE fijadas quedan a la izquierda; IA puede fijarse a la derecha. Nombre siempre permanece visible.</p>
<div id="columnSettingsList" class="column-settings-list"></div>
<p id="columnSettingsStatus" role="status" class="review-note"></p>
<div class="column-settings-actions">
<button id="resetColumns" type="button">Restablecer vista inicial</button>
<button id="exportColumns" type="button">Guardar distribución JSON</button>
<button id="importColumns" type="button">Cargar distribución JSON</button>
<input id="importColumnsFile" type="file" accept=".json,application/json" hidden>
<button id="closeColumnSettings" type="button">Cerrar</button>
</div></dialog>
<dialog id="reviewDialog" class="review-dialog"><h2>Datos exactos de la selección</h2><p>Propuesta local; no se ha enviado nada. No autoriza envío ni borrado.</p><pre id="reviewJson" class="review-json"></pre><button id="closeReviewDialog" type="button">Cerrar</button></dialog>
<div class="foot">
  <span id="status" role="status">Preparando índice…</span>
  <button id="more" type="button" hidden>Mostrar 400 más</button>
</div>
<script id="payload" type="application/json">{"metadata":` + safeScriptJson(options.metadata) + String.raw`,"nodes":[`);
    const branch: number[] = [];
    const decisionBranch: ReviewDecision[] = [];
    const reviewFolders = new Map((options.review?.folders ?? []).map(f => [f.path, f]));
    const reviewByNode: Array<{ nodeId: number; id: string; eligible: boolean; reason: string; profile: unknown }> = [];
    const directoryIds = new Map<string, number>();
    let count = 0;
    let first = true;

    const viewHash = options.review ? createHash('sha256') : undefined;
    await readIndex(indexPath, async record => {
      if (record.record === 'directory-summary') return;

      if (record.record === 'entry') {
        const parentId = record.depth === 0 ? -1 : branch[record.depth - 1] ?? -1;
        const type = record.type === 'directory' ? 0 : record.type === 'file' ? 1 : record.type === 'symlink' ? 2 : 3;
        const size = type === 0 ? summaries.get(record.path) ?? 0 : record.sizeBytes;
        const decision = decideReview(record.path, type, decisionBranch[record.depth - 1], options.metadata.rootPath);
        decisionBranch.length = record.depth + 1;
        decisionBranch[record.depth] = decision;
        const candidate = reviewFolders.get(resolve(record.path));
        if (candidate) reviewByNode.push({ nodeId: count, id: candidate.id, eligible: candidate.eligible, reason: candidate.reason, profile: candidate.profile });
        const row = [parentId, type, record.name, size, record.mtimeMs,
          type === 1 ? (allocations.get(record.path) ?? null) : null,
          record.birthtimeMs ?? null, record.atimeMs ?? null, ...decision];
        if (!first) await write(',');
        await write(safeScriptJson(row));
        first = false;
        branch.length = record.depth + 1;
        branch[record.depth] = count;
        if (type === 0) directoryIds.set(record.path, count);
        count++;
        return;
      }

      if (record.record === 'error') {
        // Los errores se muestran como hijos del directorio afectado, si existe.
        const parentId = directoryIds.get(record.path)
          ?? (record.parentPath ? directoryIds.get(record.parentPath) : undefined) ?? -1;
        const row = [parentId, 4, record.name + ' · ' + (record.code ?? 'ERROR'), 0, 0, null, null, null, 0, 3, 'Error de lectura'];
        if (!first) await write(',');
        await write(safeScriptJson(row));
        first = false;
        count++;
      }
    }, viewHash);
    if (viewHash && viewHash.digest('hex') !== options.review?.indexDigest) {
      throw new Error('La captura cambió durante la generación del HTML.');
    }

    const activityView = activityReport ? {
      thresholdDays: activityReport.thresholdDays,
      candidates: activityReport.candidates
        .filter(candidate => directoryIds.has(candidate.path))
        .map(candidate => ({
          id: directoryIds.get(candidate.path),
          family: candidate.family,
          activity: candidate.activity,
          status: candidate.suggestion,
          evidence: candidate.evidence,
          reason: candidate.reason,
          confidence: candidate.confidence,
        })),
    } : null;
    await write(String.raw`]}</script>
<script id="activityMetadata" type="application/json">` +
      safeScriptJson(activityView) + String.raw`</script>
<script id="allocationMetadata" type="application/json">` +
      safeScriptJson(allocationSummary) + String.raw`</script>
<script id="reviewMetadata" type="application/json">` + safeScriptJson(options.review ? { previewId: options.review.previewId, scanId: options.review.scanId, indexDigest: options.review.indexDigest, complete: options.review.complete, shown: options.review.shown, omitted: options.review.omitted, candidates: reviewByNode } : null) + String.raw`</script>
<script>
(() => {
  'use strict';
  const rowsHost = document.getElementById('rows');
  const status = document.getElementById('status');
  const more = document.getElementById('more');
  const search = document.getElementById('search');
  const filter = document.getElementById('typeFilter');
  const activityFilter = document.getElementById('activityFilter');
  const expand3 = document.getElementById('expand3');
  const collapse = document.getElementById('collapse');
  const sizeIndent = document.getElementById('sizeIndent');
  const unitMode = document.getElementById('unitMode');
  let indentSizes = false;
  let sizeUnit = 'binary';
  const PAGE_SIZE = 400;
  let limit = PAGE_SIZE;
  let mask = null;
  let filtering = false;
  const expanded = new Set();
  const collapsed = new Set();
  const sorted = new Map();
  const names = ['directory','file','symlink','other','error','file-group'];
  const icons = ['📁','📄','↗','•','⚠','📄'];

  let payload;
  try {
    payload = JSON.parse(document.getElementById('payload').textContent);
  } catch (error) {
    rowsHost.textContent = 'No se pudo interpretar el índice: ' + String(error);
    status.textContent = 'Error en los datos del visor';
    return;
  }
  const metadata = payload.metadata;
  const nodes = payload.nodes;
  const allocation = JSON.parse(document.getElementById('allocationMetadata').textContent);
  const activityData = JSON.parse(document.getElementById('activityMetadata').textContent);
  const review = JSON.parse(document.getElementById('reviewMetadata').textContent);
  document.getElementById('reviewMetadata').remove();
  const candidateByNode = new Map((review?.candidates || []).map(x => [x.nodeId, x]));
  const selected = new Set();
  let reviewMode = review ? 'review' : 'all';
  const columnFilters = new Map();
  let sortColumn = 'size', sortDirection = -1;
  let matched = null;
  let renderedIds = [];
  document.getElementById('activityMetadata').remove();
  const activityByPath = new Map();
  const activityKey = value => String(value).replaceAll(String.fromCharCode(92), '/').toLowerCase();
  if (activityData) {
    for (const candidate of activityData.candidates) activityByPath.set(candidate.id, candidate);
    document.getElementById('artifactCount').textContent = activityData.candidates.length.toLocaleString('es-ES');
    document.getElementById('artifactReview').textContent =
      activityData.candidates.filter(c => c.status === 'REVISAR').length.toLocaleString('es-ES');
  }
  document.getElementById('allocationMetadata').remove();
  document.getElementById('payload').remove();
  // Fecha más reciente conocida del contenido de cada carpeta.
  // No representa necesariamente la fecha de último uso.
  const latestChange = new Float64Array(nodes.length);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const modified = nodes[i][4];
    if (Number.isFinite(modified) && modified > 0) latestChange[i] = modified;
    const p = nodes[i][0];
    if (p >= 0 && latestChange[i] > latestChange[p]) latestChange[p] = latestChange[i];
  }
  const allocatedTotals = new Float64Array(nodes.length);
  const missingAllocated = new Uint32Array(nodes.length);
  for (let i = nodes.length - 1; i >= 0; i--) {
    if (nodes[i][1] === 1) {
      if (typeof nodes[i][5] === 'number' && Number.isFinite(nodes[i][5]))
        allocatedTotals[i] = nodes[i][5];
      else missingAllocated[i] = 1;
    }
    const p = nodes[i][0];
    if (p >= 0) {
      allocatedTotals[p] += allocatedTotals[i];
      missingAllocated[p] += missingAllocated[i];
    }
  }

  const children = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const parentId = nodes[i][0];
    let siblings = children.get(parentId);
    if (!siblings) { siblings = []; children.set(parentId, siblings); }
    siblings.push(i);
  }
  // Agrupación exclusiva de presentación: los archivos siguen estando en
  // el índice original. Se crea un único nodo virtual por carpeta con archivos
  // directos y su tamaño es la suma de esos archivos, no espacio adicional.
  // Conteo recursivo exacto del índice para cada directorio físico.
  // El índice se emitió en preorden, de modo que la acumulación inversa
  // agrega cada archivo una sola vez al padre sin recorrer descendientes.
  const originalNodeCount = nodes.length;
  const fileCounts = new Float64Array(originalNodeCount);
  for (let i = originalNodeCount - 1; i >= 0; i--) {
    if (nodes[i][1] === 1) fileCounts[i] = 1;
    const parent = nodes[i][0];
    if (parent >= 0) fileCounts[parent] += fileCounts[i];
  }
  // REVIEW_PRESENTATION_MODEL_BEGIN
  // Solo presentación. La clasificación, elegibilidad y seguridad no cambian.
  // 0 revisión, 1 autónomo, 2 protegido, 3 contexto, 4 incluido, 5 vacío.
  function buildReviewPresentation(entries,effectiveState,protectedCounts,eligibleIds,allowEmpty) {
    const n=entries.length;
    const state=new Uint8Array(n*2);
    const owner=new Int32Array(n*2);owner.fill(-1);
    const units=new Uint32Array(n*2);
    const childCount=new Uint32Array(n);
    for(let i=0;i<n;i++){const p=entries[i][0];if(p>=0)childCount[p]++;}
    for(let i=0;i<n;i++){
      const row=entries[i],p=row[0],type=row[1],own=row[8]??0,eff=effectiveState[i];
      if(type===0&&allowEmpty&&childCount[i]===0&&row[3]===0&&eff===0&&own===0){state[i]=5;continue;}
      if(eff!==0){state[i]=eff;continue;}
      // Las excepciones y entradas especiales no quedan cubiertas por un padre.
      const inherited=p>=0?owner[p]:-1;
      if(inherited>=0&&own===0&&(type===0||type===1)&&!protectedCounts[i]){owner[i]=inherited;state[i]=4;}
      else if(type===0&&own===0&&eligibleIds.has(i)&&!protectedCounts[i]){owner[i]=i;state[i]=0;}
    }
    for(let i=n-1;i>=0;i--){
      const row=entries[i],p=row[0],type=row[1],own=row[8]??0;
      // Una rama con conflicto propio no se disfraza de simple contexto.
      if(state[i]===0&&type===0&&owner[i]!==i&&own===0&&units[i]>0)state[i]=3;
      if(state[i]===0)units[i]++;
      if(p>=0)units[p]+=units[i];
    }
    const counts={review:0,auto:0,context:0,covered:0,empty:0,protected:0};
    for(let i=0;i<n;i++){
      if(state[i]===0)counts.review++;
      else if(state[i]===3)counts.context++;
      else if(state[i]===4)counts.covered++;
      else if(state[i]===5){counts.empty++;counts.auto++;}
      else {counts.auto++;if(state[i]===2)counts.protected++;}
    }
    return {state,owner,units,counts};
  }
  // REVIEW_PRESENTATION_MODEL_END
  // Decisión propia y estado efectivo separados; conteos reales sin grupos virtuales.
  const effective = new Uint8Array(originalNodeCount * 2), pending = new Uint32Array(originalNodeCount * 2), protectedCount = new Uint32Array(originalNodeCount * 2);
  for (let i = originalNodeCount - 1; i >= 0; i--) {
    const own = nodes[i][8] ?? 0;
    const pendingChildren = pending[i] || 0;
    const protectedChildren = protectedCount[i] || 0;
    const conflict = own === 1 && protectedChildren > 0;
    effective[i] = pendingChildren || conflict ? 0 : own;
    pending[i] = pendingChildren + (own === 0 || conflict ? 1 : 0);
    protectedCount[i] = protectedChildren + (own === 2 ? 1 : 0);
    const p = nodes[i][0];
    if (p >= 0) {
      pending[p] = (pending[p] || 0) + pending[i];
      protectedCount[p] = (protectedCount[p] || 0) + protectedCount[i];
    }
  }
  const eligibleIds=new Set([...candidateByNode.keys()].filter(isEligible));
  const presentation=buildReviewPresentation(nodes,effective,protectedCount,eligibleIds,Number(metadata.errors)===0);
  const reviewState=presentation.state, reviewOwner=presentation.owner, reviewUnits=presentation.units;
  const counts=presentation.counts;
  document.getElementById('pendingCount').textContent=counts.review.toLocaleString('es-ES');
  document.getElementById('autoCount').textContent=counts.auto.toLocaleString('es-ES');
  document.getElementById('reviewPending').title='Unidades de revisión, sin contar contextos ni descendientes incluidos dos veces';
  document.getElementById('reviewAuto').title='Resueltos por reglas, protegidos y directorios vacíos: según la captura';
  document.getElementById('reviewSummary').setAttribute('aria-live','polite');
  document.getElementById('reviewSummary').textContent=counts.review+' unidades de revisión · '+counts.context+' carpetas de contexto · '+counts.covered+' entradas incluidas · '+counts.auto+' resueltas o sin contenido ('+counts.protected+' protegidas, '+counts.empty+' vacías). Los contextos y grupos virtuales no son decisiones adicionales.';
  if(review){
    document.getElementById('aiAvailable').hidden=false;
    const topEligible=[...eligibleIds].filter(id=>reviewOwner[id]===id).length;
    document.getElementById('aiAvailable').textContent=topEligible+' fichas IA principales disponibles';
    document.getElementById('aiAvailable').title=eligibleIds.size+' fichas elegibles incluyendo alternativas descendientes; no se pueden seleccionar juntas si se solapan.';
  }
  const displayParents = new Map();
  for (const [parentId, siblingIds] of [...children.entries()]) {
    if (parentId < 0 || nodes[parentId]?.[1] !== 0) continue;
    const directFiles = siblingIds.filter(id => nodes[id][1] === 1);
    if (directFiles.length === 0) continue;
    const totalBytes = directFiles.reduce((total, id) => total + nodes[id][3], 0);
    const groupId = nodes.length;
    nodes.push([
      parentId, 5,
      '[' + directFiles.length.toLocaleString('es-ES') + (directFiles.length === 1 ? ' Archivo]' : ' Archivos]'),
      totalBytes, 0
    ]);
    children.set(parentId, siblingIds.filter(id => nodes[id][1] !== 1).concat(groupId));
    children.set(groupId, directFiles);
    for (const fileId of directFiles) displayParents.set(fileId, groupId);
    let allocated = 0, missing = 0;
    for (const fileId of directFiles) {
      allocated += allocatedTotals[fileId];
      missing += missingAllocated[fileId];
    }
    nodes[groupId][5] = missing ? null : allocated;
    pending[groupId] = directFiles.reduce((n,id) => n + pending[id], 0);
    protectedCount[groupId] = directFiles.reduce((n,id) => n + protectedCount[id], 0);
    effective[groupId] = pending[groupId] ? 0 : protectedCount[groupId] ? 2 : 1;
    nodes[groupId][8] = effective[groupId]; nodes[groupId][9] = 4; nodes[groupId][10] = 'Agrupación visual, no es una carpeta real';
    reviewUnits[groupId]=directFiles.reduce((n,id)=>n+reviewUnits[id],0);
    const firstOwner=reviewOwner[directFiles[0]];
    const allCovered=firstOwner>=0&&directFiles.every(id=>reviewState[id]===4&&reviewOwner[id]===firstOwner);
    reviewState[groupId]=allCovered?4:reviewUnits[groupId]>0?3:effective[groupId]===0?3:effective[groupId];
    if(allCovered)reviewOwner[groupId]=firstOwner;
    // Los grupos pequeños se muestran abiertos como en TreeSize. Los grandes,
    // plegados: no creamos miles de filas al abrir el HTML.
    if (!review && directFiles.length <= 20) expanded.add(groupId);
  }

  function parentOf(id) {
    return displayParents.has(id) ? displayParents.get(id) : nodes[id][0];
  }

  const roots = children.get(-1) || [];
  roots.forEach(id => expanded.add(id));

  document.getElementById('root').textContent = metadata.rootPath;
  document.getElementById('computer').textContent = 'Equipo: ' + metadata.computer;
  document.getElementById('entries').textContent = Number(metadata.entries).toLocaleString('es-ES');
  document.getElementById('files').textContent = Number(metadata.files).toLocaleString('es-ES');
  document.getElementById('directories').textContent = Number(metadata.directories).toLocaleString('es-ES');
  document.getElementById('errors').textContent =
    (Number(metadata.errors) > 0 ? '✗ ' : '✓ ') + Number(metadata.errors).toLocaleString('es-ES');
  document.getElementById('errors').classList.add(Number(metadata.errors) > 0 ? 'state-problem' : 'state-ok');

  // Los bytes del índice son tamaño lógico. GB usa 1000; GiB usa 1024.
  // Nunca llamar GB a un valor calculado dividiendo entre 1024.
  function formatNumber(value, maximumFractionDigits = 2) {
    return value.toLocaleString('es-ES', { maximumFractionDigits });
  }
  function formatBytes(bytes, mode = sizeUnit) {
    if (!Number.isFinite(bytes) || bytes < 0) return '—';
    if (mode === 'bytes') return formatNumber(bytes, 0) + ' B';
    if (mode === 'GB') return formatNumber(bytes / 1e9) + ' GB';
    if (mode === 'GiB') return formatNumber(bytes / (1024 ** 3)) + ' GiB';
    const binary = mode !== 'decimal';
    const base = binary ? 1024 : 1000;
    const units = binary ? ['B','KiB','MiB','GiB','TiB','PiB'] : ['B','KB','MB','GB','TB','PB'];
    let value = bytes;
    let unit = 0;
    while (value >= base && unit < units.length - 1) { value /= base; unit++; }
    return formatNumber(value, unit >= 2 ? 2 : 0) + ' ' + units[unit];
  }
  const logicalBytes = metadata.sizeBytes;
  document.getElementById('decimalTotal').textContent = formatBytes(logicalBytes, 'GB');
  document.getElementById('binaryTotal').textContent = formatBytes(logicalBytes, 'GiB');
  document.getElementById('exactTotal').textContent = formatBytes(logicalBytes, 'bytes');
  function refreshTotalSize() {
    document.getElementById('totalSize').textContent = formatBytes(logicalBytes);
  }
  refreshTotalSize();
  if (allocation) {
    document.getElementById('allocatedTotal').textContent =
      formatBytes(allocation.allocatedBytesMeasured) +
      (allocation.complete ? '' : ' (parcial)');
    document.getElementById('allocationStatus').textContent =
      allocation.measuredFiles.toLocaleString('es-ES') + ' / ' +
      allocation.totalFiles.toLocaleString('es-ES') + ' archivos · ' +
      allocation.failedFiles + ' fallos';
    document.getElementById('allocationStatus').classList.add(allocation.complete ? 'state-ok' : 'state-review');
    document.getElementById('allocationStatus').textContent =
      (allocation.complete ? '✓ ' : '! ') + document.getElementById('allocationStatus').textContent;
  }

  const slash = metadata.rootPath.includes(String.fromCharCode(92)) ? String.fromCharCode(92) : '/';
  function pathOf(id) {
    const parts = [];
    while (id >= 0 && parentOf(id) >= 0) {
      // El grupo no existe en disco: nunca se intercala en las rutas locales.
      if (nodes[id][1] !== 5) parts.push(nodes[id][2]);
      id = parentOf(id);
    }
    return metadata.rootPath + (parts.length && !metadata.rootPath.endsWith(slash) ? slash : '') + parts.reverse().join(slash);
  }
  function fileUrl(path) {
    const normalized = path.split(String.fromCharCode(92)).join('/');
    const encoded = encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F');
    if (normalized.startsWith('//')) return 'file:' + encoded;
    if (normalized.startsWith('/')) return 'file://' + encoded;
    return 'file:///' + encoded;
  }

  const originLabels = ['Pendiente','Regla local','Heredado','Excepción','Agrupación','Conflicto'];
  function stateLabel(id) { return ['Revisar','Autónomo','Protegido','Contiene pendientes','Incluido','Vacía'][reviewState[id]] || 'Revisar'; }
  function originLabel(id) { return nodes[id][8] !== effective[id] ? 'Conflicto' : originLabels[nodes[id][9] ?? 0]; }
  function isEligible(id) {
    return Boolean(review?.complete && candidateByNode.get(id)?.eligible && effective[id] === 0 && nodes[id][1] === 0);
  }
  function columnValue(id, key) {
    const node = nodes[id], type = node[1];
    switch(key) {
      case 'name': return String(node[2]);
      case 'size': return type === 4 ? null : node[3];
      case 'share': return logicalShare(node[3], metadata.sizeBytes, type === 4);
      case 'allocated': return !allocation ? null : type === 0 ? (missingAllocated[id] ? null : allocatedTotals[id]) : type === 1 || type === 5 ? node[5] ?? null : null;
      case 'modified': return type === 5 ? null : type === 0 ? latestChange[id] || null : node[4] || null;
      case 'created': return node[6] || null;
      case 'accessed': return node[7] || null;
      case 'type': return names[type];
      case 'state': return stateLabel(id);
      case 'origin': return originLabel(id);
      case 'selected': return selected.has(id) ? 'Seleccionada' : isEligible(id) ? 'Disponible' : 'Bloqueada';
    }
    return null;
  }
  function compareRows(a,b) {
    const x = columnValue(a, sortColumn), y = columnValue(b, sortColumn);
    if (x == null || y == null) return x == null ? (y == null ? a-b : 1) : -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x-y : String(x).localeCompare(String(y), 'es', {numeric:true});
    return c * sortDirection || a-b;
  }
  function childrenSorted(parentId) {
    let list = sorted.get(parentId);
    if (list) return list;
    const original = children.get(parentId) || [];
    list = original.slice().sort(compareRows);
    sorted.set(parentId, list);
    return list;
  }

  function computeMatches() {
    const query = search.value.trim().toLowerCase();
    const kind = filter.value;
    const activityKind = activityFilter.value;
    filtering = Boolean(query) || kind !== 'all' || activityKind !== 'all' || reviewMode !== 'all' || columnFilters.size > 0;
    if (!filtering) { mask = null; matched = null; return; }

    mask = new Uint8Array(nodes.length);
    matched = new Uint8Array(nodes.length);
    const predicates = [...columnFilters];
    const pathQuery = query.includes('/') || query.includes(String.fromCharCode(92));
    for (let i = 0; i < nodes.length; i++) {
      if (kind !== 'all' && names[nodes[i][1]] !== kind) continue;
      const viewState=reviewState[i];
      const p=nodes[i][0];
      const protectedException=viewState===2&&nodes[i][9]!==2&&p>=0&&effective[p]===0;
      if (reviewMode==='review'&&![0,3,4].includes(viewState)&&!protectedException) continue;
      if (reviewMode==='auto'&&![1,2,5].includes(viewState)) continue;
      if (predicates.some(([key,predicate]) => !predicate(columnValue(i,key),i))) continue;
      if (activityKind !== 'all') {
        const candidate = activityByPath.get(i);
        if (!candidate || (activityKind === 'review' && candidate.status !== 'REVISAR')) continue;
      }
      if (query && !String(nodes[i][2]).toLowerCase().includes(query)
          && (!pathQuery || !pathOf(i).toLowerCase().includes(query))) continue;

      matched[i] = 1;
      let parent = i;
      while (parent >= 0 && mask[parent] === 0) {
        mask[parent] = 1;
        parent = parentOf(parent);
      }
    }
  }

  function formatFileDate(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
      ? new Date(value).toLocaleString('es-ES', {
          day: '2-digit', month: '2-digit', year: 'numeric',
          hour: '2-digit', minute: '2-digit',
        })
      : '—';
  }

  function branchOpen(id) {
    if(collapsed.has(id))return false;
    if(expanded.has(id))return true;
    if(!filtering)return false;
    const explicitFilter=Boolean(search.value.trim())||filter.value!=='all'||activityFilter.value!=='all'||columnFilters.size>0;
    if(reviewMode==='review'&&!explicitFilter){
      if(reviewOwner[id]===id)return false;
      if(nodes[id][1]===5){
        // No ocultar archivos pendientes independientes ni excepciones
        // detrás de un grupo puramente visual.
        return reviewUnits[id]>0||(children.get(id)||[]).some(child=>reviewState[child]===2&&nodes[child][9]!==2&&effective[nodes[child][0]]===0);
      }
      if(reviewState[id]===2)return false;
    }
    return true;
  }
  function makeRow(id, depth) {
    const node = nodes[id];
    const type = node[1];
    const hasChildren = (type === 0 || type === 5) && (children.get(id) || []).length > 0;
    const open = hasChildren && branchOpen(id);

    const row = document.createElement('div');
    row.className = 'row' + (type === 4 ? ' error' : '') + (matched && !matched[id] ? ' context-row' : '');
    if (type === 4) row.setAttribute('aria-label', 'Error de lectura del inventario');
    const allocatedValue = type === 0 ? (missingAllocated[id] ? null : allocatedTotals[id])
      : type === 5 ? node[5]
      : type === 1 ? node[5] : null;
    row.title = (type === 5 ? 'Grupo virtual de archivos · ' : '') + pathOf(id) +
      '\nTamaño lógico: ' + formatBytes(node[3], 'bytes') +
      ' · ' + formatBytes(node[3], 'GB') + ' · ' + formatBytes(node[3], 'GiB') +
      '\nOcupado en archivos: ' + (allocation && allocatedValue !== null ?
        formatBytes(allocatedValue, 'bytes') : 'No disponible');


    const content = document.createElement('div');
    content.className = 'content';
    const treeCell = document.createElement('div');
    treeCell.className = 'treecell';
    treeCell.style.paddingLeft = Math.min(depth, 40) * 18 + 'px';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'toggle' + (hasChildren ? '' : ' empty');
    toggle.textContent = open ? '⌄' : '›';
    toggle.setAttribute('aria-label', open ? 'Colapsar carpeta' : 'Expandir carpeta');
    if (hasChildren) toggle.addEventListener('click', event => {
      event.stopPropagation();
      if (open) { collapsed.add(id); expanded.delete(id); }
      else { collapsed.delete(id); expanded.add(id); }
      render();
    });

    const icon = document.createElement('span');
    icon.className = 'icon';
    icon.textContent = icons[type];
    const size = document.createElement('span');
    size.className = 'size';
    size.textContent = type === 4 ? '—' : formatBytes(node[3]);
    if (indentSizes) {
      size.classList.add('size-indented');
      size.style.setProperty('--size-offset', Math.min(depth, 10) * 14 + 'px');
    }

    let name;
    if (type === 0) {
      name = document.createElement('a');
      name.className = 'name-link';
      name.href = fileUrl(pathOf(id));
      name.title = 'Abrir carpeta local: ' + pathOf(id);
      name.textContent = node[2];
      name.addEventListener('click', event => event.stopPropagation());
    } else {
      name = document.createElement('span');
      name.className = 'name';
      name.textContent = node[2];
    }

    const allocatedCell = document.createElement('span');
    allocatedCell.className = 'allocated';
    allocatedCell.textContent = allocation && allocatedValue !== null
      ? formatBytes(allocatedValue) : '—';
    if (!allocation || allocatedValue === null) allocatedCell.classList.add('unknown');
    allocatedCell.title = allocation && allocatedValue !== null
      ? formatBytes(allocatedValue, 'bytes') + ' asignados (archivos)'
      : 'No medido o hay archivos sin medición';

    const modifiedCell = document.createElement('span');
    modifiedCell.className = 'modified';
    const modifiedAt = type === 5 ? null :
      type === 0 ? latestChange[id] : node[4];
    modifiedCell.textContent = formatFileDate(modifiedAt);
    modifiedCell.title = type === 0
      ? 'Última modificación conocida entre esta carpeta y sus descendientes. No es último uso.'
      : type === 5 ? 'Nodo virtual: sin fecha propia'
      : 'Fecha de modificación del archivo (mtime)';

    const createdCell = document.createElement('span');
    createdCell.className = 'created';
    createdCell.textContent = type === 5 ? '—' : formatFileDate(node[6]);
    createdCell.title = type === 5
      ? 'Nodo virtual sin fechas'
      : 'Creación de la entrada en el sistema de archivos (birthtime). Puede variar al copiar.';

    const accessedCell = document.createElement('span');
    accessedCell.className = 'accessed';
    accessedCell.textContent = type === 5 ? '—' : formatFileDate(node[7]);
    accessedCell.title = type === 5
      ? 'Nodo virtual sin fechas'
      : 'Último acceso registrado (atime), no necesariamente uso humano. Puede no actualizarse.';

    const fileCount = document.createElement('span');
    fileCount.className = 'file-count';
    if (type === 0) {
      const total = fileCounts[id] || 0;
      fileCount.textContent = '(' + total.toLocaleString('es-ES') + (total === 1 ? ' archivo)' : ' archivos)');
      fileCount.title = 'Archivos contenidos en esta carpeta y sus subcarpetas';
      if (total === 0) fileCount.classList.add('zero');
    } else if (type === 5) {
      fileCount.textContent = '';
    }

    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = type === 0 ? 'carpeta' : type === 1 ? 'archivo' : type === 5 ? 'grupo virtual' : names[type];
    // La jerarquía y el número de archivos quedan juntos; el tamaño se
    // alinea a la derecha, como en la referencia del usuario.
    treeCell.append(toggle, icon, name);
    if (type === 0) {
      treeCell.append(fileCount);
      const artifact = activityByPath.get(id);
      if (artifact) {
        const marker = document.createElement('span');
        marker.className = 'artifact-label' + (artifact.status === 'REVISAR' ? ' review' : '');
        marker.textContent = artifact.status === 'REVISAR' ? '! REVISAR' : 'ℹ OBSERVAR';
        marker.title = artifact.family + ' · ' + artifact.activity + ' · ' +
          artifact.evidence + ' · ' + artifact.reason +
          ' · Confianza en el patrón: ' + artifact.confidence;
        treeCell.append(marker);
      }
    }
    const decisionCell = document.createElement('span');
    const viewState=reviewState[id];
    decisionCell.className='review-cell '+['state-pending','state-autonomous','state-protected','state-context','state-covered','state-empty'][viewState];
    decisionCell.style.setProperty('--decision-indent',Math.min(depth,40)*18+'px');
    const decisionLabel=document.createElement('span');
    decisionLabel.className='decision-label';
    decisionLabel.textContent=(['⚠ ','✓ ','◆ ','','',''][viewState])+stateLabel(id)+(viewState===3&&reviewUnits[id]?' ('+reviewUnits[id].toLocaleString('es-ES')+')':'');
    decisionCell.append(decisionLabel);
    const included=reviewOwner[id]>=0&&reviewOwner[id]!==id?' · Incluido en la ficha de '+pathOf(reviewOwner[id])+'; no aprobado':'';
    decisionCell.title=decisionLabel.textContent+' · Nivel '+depth+' · '+nodes[id][10]+included+(nodes[id][8]!==effective[id]?' · Rama con pendientes o excepciones protegidas':'')+' · Nunca autoriza borrado';
    const originCell = document.createElement('span'); originCell.className = 'origin-cell'; originCell.textContent = originLabel(id);
    const aiCell = document.createElement('span'); aiCell.className = 'ai-cell';
    if (review && type === 0 && isEligible(id)) {
      const box = document.createElement('input'); box.type = 'checkbox'; box.checked = selected.has(id);
      box.disabled = !isEligible(id) || Boolean(matched && !matched[id]);
      box.setAttribute('aria-label','Seleccionar ficha de ' + node[2]);
      box.title = candidateByNode.get(id)?.reason || 'Sin ficha preparada; no se envía';
      box.addEventListener('click', e => e.stopPropagation());
      box.addEventListener('change', () => { if (box.checked) addSelected(id); else selected.delete(id); updateSelection(); refreshRows(); });
      aiCell.append(box);
    } else {aiCell.textContent='—';aiCell.title=candidateByNode.get(id)?.reason||'No hay ficha elegible para esta entrada';}
    const shareCell=document.createElement('span');shareCell.className='share-cell';
    const share=columnValue(id,'share');
    if(share===null){
      shareCell.classList.add('unknown');shareCell.textContent='—';
      shareCell.title='Porcentaje no disponible: error, tamaño inválido o inventario sin bytes';
    }else{
      const track=document.createElement('span');track.className='share-track';track.setAttribute('aria-hidden','true');
      const fill=document.createElement('span');fill.className='share-fill';fill.style.width=share+'%';track.append(fill);
      const value=document.createElement('span');value.className='share-value';value.textContent=formatLogicalShare(share);
      shareCell.title=share.toLocaleString('es-ES',{maximumSignificantDigits:8})+' % del tamaño lógico total del inventario. No es espacio físico ni espacio recuperable. Los tamaños de padres e hijos se solapan.';
      shareCell.append(track,value);
    }
    const cells = {name:treeCell,size,share:shareCell,allocated:allocatedCell,modified:modifiedCell,created:createdCell,accessed:accessedCell,type:kind,state:decisionCell,origin:originCell,selected:aiCell};
    for (const key of visibleColumnKeys(columnLayout)) {
      const cell=cells[key];cell.dataset.col=key;content.append(cell);
    }
    row.append(content);
    if (hasChildren) {
      row.style.cursor = 'pointer';
      row.addEventListener('click', event => {
        if (event.target === toggle || event.target === name) return;
        if (open) { collapsed.add(id); expanded.delete(id); }
        else { collapsed.delete(id); expanded.add(id); }
        render();
      });
    }
    return row;
  }

  function render() {
    const treeViewport = rowsHost.parentElement;
    const oldScroll = treeViewport.scrollTop;
    renderedIds = [];
    const fragment = document.createDocumentFragment();
    const stack = childrenSorted(-1).slice().reverse().map(id => [id, 0]);
    let count = 0;
    let truncated = false;

    while (stack.length) {
      const pair = stack.pop();
      const id = pair[0], depth = pair[1];
      if (mask && !mask[id]) continue;
      if (count >= limit) { truncated = true; break; }
      fragment.appendChild(makeRow(id, depth));
      renderedIds.push(id);
      count++;
      if ((nodes[id][1] === 0 || nodes[id][1] === 5) && branchOpen(id)) {
        const childIds = childrenSorted(id);
        for (let i = childIds.length - 1; i >= 0; i--) {
          if (!mask || mask[childIds[i]]) stack.push([childIds[i], depth + 1]);
        }
      }
    }

    rowsHost.replaceChildren(fragment);
    treeViewport.scrollTop = oldScroll;
    updateSelection();
    more.hidden = !truncated;
    status.textContent = (count === 0 ? 'Sin resultados · ' : 'Mostrando ' + count.toLocaleString('es-ES') + ' filas · ')
      + metadata.entries.toLocaleString('es-ES') + ' entradas indexadas'
      + (truncated ? ' · Despliega o pulsa «Mostrar más»' : '');
  }

  let searchTimer;
  function onFilterChanged() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      limit = PAGE_SIZE;
      status.textContent = 'Buscando…';
      computeMatches();
      render();
    }, 250);
  }
  search.addEventListener('input', onFilterChanged);
  filter.addEventListener('change', onFilterChanged);
  activityFilter.addEventListener('change', onFilterChanged);

  more.onclick = () => { limit += PAGE_SIZE; render(); };
  sizeIndent.onclick = () => {
    indentSizes = !indentSizes;
    sizeIndent.setAttribute('aria-pressed', String(indentSizes));
    sizeIndent.textContent = 'Indentar tamaños: ' + (indentSizes ? 'Sí' : 'No');
    render();
  };
  unitMode.addEventListener('change', () => {
    sizeUnit = unitMode.value;
    refreshTotalSize();
    render();
  });
  collapse.onclick = () => {
    expanded.clear();
    collapsed.clear();
    for (const id of roots) collapsed.add(id);
    limit = PAGE_SIZE;
    render();
  };
  expand3.onclick = () => {
    expanded.clear();
    collapsed.clear();
    for (let i = 0; i < nodes.length; i++) {
      if ((nodes[i][1] === 0 || nodes[i][1] === 5) && depthOf(i) < 3) expanded.add(i);
    }
    limit = PAGE_SIZE;
    render();
  };
  function depthOf(id) {
    let depth = 0;
    while (parentOf(id) >= 0) { depth++; id = parentOf(id); }
    return depth;
  }


  function refreshReviewButtons() {
    for (const [id,mode] of [['reviewPending','review'],['reviewAuto','auto'],['reviewAll','all']])
      document.getElementById(id).setAttribute('aria-pressed',String(reviewMode === mode));
  }
  function refreshRows() { sorted.clear(); computeMatches(); render(); }
  for (const [id,mode] of [['reviewPending','review'],['reviewAuto','auto'],['reviewAll','all']]) {
    document.getElementById(id).onclick = () => { reviewMode=mode; refreshReviewButtons(); collapsed.clear(); limit=PAGE_SIZE; refreshRows(); };
  }
  function overlaps(a,b) {
    for(let p=nodes[a][0];p>=0;p=nodes[p][0]) if(p===b)return true;
    for(let p=nodes[b][0];p>=0;p=nodes[p][0]) if(p===a)return true;
    return false;
  }
  function addSelected(id) {
    if (!isEligible(id)) return false;
    if ([...selected].some(other => other!==id && overlaps(other,id))) {
      document.getElementById('selectionNotice').textContent='No se selecciona una carpeta junto con un padre o hijo ya seleccionado.';
      return false;
    }
    selected.add(id);return true;
  }
  function updateSelection() {
    const count = selected.size;
    const visible = new Set(renderedIds);
    const hidden = [...selected].filter(id => !visible.has(id)).length;
    const available=renderedIds.some(id=>isEligible(id)&&(!matched||matched[id])&&!selected.has(id));
    document.getElementById('selectVisible').hidden=!available;
    document.getElementById('selectionActions').hidden=count===0;
    document.getElementById('aiToolbar').hidden=!review||(!available&&count===0&&!document.getElementById('selectionNotice').textContent);
    document.getElementById('selectionSummary').textContent = count + ' fichas seleccionadas' + (hidden ? ' ('+hidden+' fuera de la página visible)' : '') + ' · no se ha enviado nada';
    document.getElementById('showReviewJson').disabled = count === 0;
    document.getElementById('downloadReview').disabled = count === 0;
  }
  function approvalDocument() {
    return {schema:'ansyswarden.tree-ai-approval.v1', scanId:review.scanId, previewId:review.previewId, indexDigest:review.indexDigest,
      exportedAt:new Date().toISOString(), status:'PREPARED_LOCALLY_NOT_SENT', requiresSeparateSendConfirmation:true,
      candidates:[...selected].filter(isEligible).map(id => { const f=candidateByNode.get(id); return {id:f.id, profile:f.profile}; })};
  }
  if (review) {
    document.getElementById('reviewDetails').hidden=false;
    document.getElementById('reviewSummary').textContent+=' '+eligibleIds.size+' fichas elegibles, '+review.shown+' preparadas; '+review.omitted+' carpetas fuera del límite. HTML privado. No se ha enviado nada.';
    document.getElementById('selectVisible').onclick = () => { for(const id of renderedIds) if(!matched||matched[id]) addSelected(id); refreshRows(); };
    document.getElementById('clearSelected').onclick = () => { selected.clear(); document.getElementById('selectionNotice').textContent=''; refreshRows(); };
    document.getElementById('showReviewJson').onclick = () => {
      if(!selected.size)return;
      document.getElementById('reviewJson').textContent=JSON.stringify(approvalDocument(),null,2);
      document.getElementById('reviewDialog').showModal();
    };
    const restoreFile=document.getElementById('restoreFile');
    document.getElementById('restoreReview').onclick=()=>restoreFile.click();
    restoreFile.addEventListener('change',()=>document.getElementById('advancedOptions').close());
    restoreFile.addEventListener('change',async()=>{
      const file=restoreFile.files?.[0];restoreFile.value='';
      if(!file)return;
      try{
        if(file.size>1024*1024)throw new Error('Archivo demasiado grande');
        const imported=JSON.parse(await file.text());
        if(imported.schema!=='ansyswarden.tree-ai-approval.v1'||imported.scanId!==review.scanId||
          imported.previewId!==review.previewId||imported.indexDigest!==review.indexDigest||
          imported.status!=='PREPARED_LOCALLY_NOT_SENT'||imported.requiresSeparateSendConfirmation!==true||
          !Array.isArray(imported.candidates)||imported.candidates.length>review.candidates.length)throw new Error('La selección no pertenece a esta vista y captura');
        const byId=new Map(review.candidates.map(c=>[c.id,c]));
        const proposed=new Set();
        for(const entry of imported.candidates){
          const c=byId.get(entry.id);
          if(!c||!isEligible(c.nodeId)||JSON.stringify(entry.profile)!==JSON.stringify(c.profile)||
            proposed.has(c.nodeId)||[...proposed].some(other=>overlaps(other,c.nodeId)))throw new Error('Hay fichas modificadas, bloqueadas o solapadas');
          proposed.add(c.nodeId);
        }
        // No recuperar de otra captura ni conceder permiso de envío.
        selected.clear();for(const id of proposed)selected.add(id);refreshRows();
      }catch(error){alert('No se ha recuperado la selección: '+error.message);}
    });
    document.getElementById('downloadReview').onclick = () => {
      if(!selected.size)return;
      const blob=new Blob([JSON.stringify(approvalDocument(),null,2)+'\n'],{type:'application/json'});
      const url=URL.createObjectURL(blob), a=document.createElement('a');
      a.href=url; a.download='tree-ai-revision-'+review.scanId+'.json'; document.body.append(a); a.click(); a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
  }
  document.getElementById('closeReviewDialog').onclick=()=>document.getElementById('reviewDialog').close();
  document.getElementById('openAdvanced').onclick=()=>document.getElementById('advancedOptions').showModal();
  document.getElementById('closeAdvanced').onclick=()=>document.getElementById('advancedOptions').close();
  const menu=document.getElementById('columnMenu');
  const filterButtons=[...document.querySelectorAll('#columnHeaders button')];
  function updateHeaders() {
    for(const button of filterButtons) {
      const key=button.dataset.col;
      button.setAttribute('aria-pressed',String(columnFilters.has(key)));
      if(!button.dataset.label)button.dataset.label=button.textContent.replace(/ ▾$/,'');
      button.textContent=(columnLayout.pinned.includes(key)?'📌 ':'')+button.dataset.label+(sortColumn===key?(sortDirection===1?' ↑':' ↓'):' ▾')+(columnFilters.has(key)?' •':'');
      button.setAttribute('aria-sort',sortColumn===key?(sortDirection===1?'ascending':'descending'):'none');
    }
    updateLayoutStatus();
  }
  function openMenu(button) {
    const key=button.dataset.col;
    menu.replaceChildren();
    function action(text,fn) { const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;menu.append(b); }
    function field(label,type,value='') {const l=document.createElement('label');l.textContent=label;const input=document.createElement('input');input.type=type;input.value=value;l.append(input);menu.append(l);return input;}
    const close=()=>menu.hidden=true;
    action('↑ Orden ascendente',()=>{sortColumn=key;sortDirection=1;updateHeaders();refreshRows();close();});
    action('↓ Orden descendente',()=>{sortColumn=key;sortDirection=-1;updateHeaders();refreshRows();close();});
    action('Quitar filtro',()=>{columnFilters.delete(key);updateHeaders();refreshRows();close();});
    if(columnGroup(key)==='tree'){
      action('← Mover a la izquierda',()=>{moveByStep(key,-1);close();});
      action('Mover a la derecha →',()=>{moveByStep(key,1);close();});
    }
    action(columnLayout.pinned.includes(key)?'Desinmovilizar columna':key==='selected'?'Inmovilizar a la derecha':'Inmovilizar a la izquierda',()=>{togglePinned(key);close();});
    if(key!=='name')action('Ocultar columna',()=>{toggleVisible(key);close();});
    const old=columnFilters.get(key)?.config;
    function choose(label,values,value) {const l=document.createElement('label');l.textContent=label;const select=document.createElement('select');for(const [v,t] of values){const o=document.createElement('option');o.value=v;o.textContent=t;select.append(o);}select.value=value;l.append(select);menu.append(l);return select;}
    let predicate, config;
    if(['size','share','allocated','modified','created','accessed'].includes(key)){
      const percent=key==='share';
      const dates=!['size','share','allocated'].includes(key);
      const min=field(dates?'Desde':percent?'Mínimo (%)':'Mínimo',dates?'date':'number',old?.min||'');
      const max=field(dates?'Hasta':percent?'Máximo (%)':'Máximo',dates?'date':'number',old?.max||'');
      if(!dates){min.min='0';max.min='0';min.step='any';max.step='any';if(percent){min.max='100';max.max='100';}}
      const units=dates||percent?null:choose('Unidad',[['1','Bytes'],['1000','KB'],['1000000','MB'],['1000000000','GB'],['1073741824','GiB']],old?.unit||'1000000');
      const unknown=document.createElement('label'), box=document.createElement('input');
      box.type='checkbox';box.checked=Boolean(old?.unknown);unknown.append(box,' Solo valores desconocidos');menu.append(unknown);
      config=()=>({min:min.value,max:max.value,unknown:box.checked,unit:units?.value||'1',invalid:!min.checkValidity()||!max.checkValidity()});
      predicate=c=>v=>{if(c.unknown)return v==null; if(v==null)return !c.min&&!c.max;
        const lo=c.min?(dates?new Date(c.min+'T00:00:00').getTime():Number(c.min)*Number(c.unit)):-Infinity;
        const hi=c.max?(dates?new Date(c.max+'T23:59:59.999').getTime():Number(c.max)*Number(c.unit)):Infinity;
        return v>=lo&&v<=hi;};
    }else if(key==='name'){
      const operator=choose('Condición',[['contains','Contiene'],['not','No contiene'],['equals','Coincidencia exacta']],old?.operator||'contains');
      const input=field('Texto','text',old?.query||'');
      config=()=>({query:input.value,operator:operator.value});predicate=c=>v=>{const x=String(v).toLowerCase(),q=c.query.toLowerCase();return c.operator==='equals'?x===q:c.operator==='not'?!x.includes(q):x.includes(q);};
    }else{
      const values=key==='type'?names:key==='state'?['Revisar','Autónomo','Protegido','Contiene pendientes','Incluido','Vacía']:key==='origin'?originLabels:['Seleccionada','Disponible','Bloqueada'];
      const boxes=values.map(value=>{const label=document.createElement('label'),box=document.createElement('input');
        box.type='checkbox';box.checked=old?.values?old.values.includes(value):true;label.append(box,' '+value);menu.append(label);return [value,box];});
      const extension=key==='type'?field('Extensión de archivo (opcional, p. ej. .java)','text',old?.extension||''):null;
      config=()=>({values:boxes.filter(x=>x[1].checked).map(x=>x[0]),extension:extension?.value.trim().toLowerCase()||''});
      predicate=c=>(v,id)=>c.values.includes(v)&&(!c.extension||(v==='file'&&String(nodes[id][2]).toLowerCase().endsWith(c.extension.startsWith('.')?c.extension:'.'+c.extension)));
    }
    action('Aplicar filtro',()=>{const c=config();if(c.invalid&&!c.unknown){alert('Introduce un intervalo válido.');return;}if(c.min&&c.max&&!c.unknown&&(['size','share','allocated'].includes(key)?Number(c.min)>Number(c.max):c.min>c.max)){alert('El mínimo no puede superar al máximo.');return;}const fn=predicate(c);fn.config=c;columnFilters.set(key,fn);limit=PAGE_SIZE;collapsed.clear();updateHeaders();refreshRows();close();});
    action('Cerrar',close);
    menu.hidden=false;
    const rect=button.getBoundingClientRect();
    menu.style.left=Math.max(4,Math.min(rect.left,innerWidth-menu.offsetWidth-8))+'px';
    menu.style.top=Math.max(4,Math.min(rect.bottom,innerHeight-menu.offsetHeight-8))+'px';
  }
  // COLUMN_LAYOUT_MODEL_BEGIN
  // Modelo puro, independiente de los datos y de la selección IA.
  const COLUMN_KEYS=['name','size','share','allocated','modified','created','accessed','type','state','origin','selected'];
  const REVIEW_ORDER=['name','state','origin','size','share','allocated','modified','created','accessed','type','selected'];
  function columnGroup(key) {return key==='selected'?'ia':'tree';}
  function sameMoveGroup(layout,a,b) {return columnGroup(a)===columnGroup(b)&&layout.pinned.includes(a)===layout.pinned.includes(b);}
  const DEFAULT_WIDTHS={name:340,size:145,share:190,allocated:165,modified:170,created:160,accessed:190,type:100,state:260,origin:130,selected:80};
  function logicalShare(bytes,total,isError=false) {
    if(isError||!Number.isFinite(bytes)||bytes<0||!Number.isFinite(total)||total<=0||bytes>total)return null;
    return bytes/total*100;
  }
  function formatLogicalShare(value) {
    if(value===null)return '—';
    if(value>0&&value<0.01)return '<0,01 %';
    return value.toLocaleString('es-ES',{maximumFractionDigits:2})+' %';
  }
  // Reservar espacio para el estado, incluso con una columna estrecha.
  function decisionIndentLimit(width) {return Math.max(0,width-146);}
  function clampWidth(key,width) {
    return Math.max(key==='name'?160:70,Math.min(1200,Math.round(Number.isFinite(width)?width:DEFAULT_WIDTHS[key])));
  }
  function defaultColumnLayout(isReview) {
    return {version:1,order:[...(isReview?REVIEW_ORDER:COLUMN_KEYS)],hidden:isReview?['origin','allocated','modified','created','accessed','type']:[],pinned:['name'],widths:{...DEFAULT_WIDTHS}};
  }
  function normalizeColumnLayout(raw,isReview) {
    const base=defaultColumnLayout(isReview);
    if(!raw||raw.version!==1)return base;
    const validList=value=>Array.isArray(value)?[...new Set(value.filter(k=>COLUMN_KEYS.includes(k)))]:[];
    const order=validList(raw.order);
    // Migrar distribuciones anteriores sin cambiar el orden relativo de sus columnas.
    if(!order.includes('share')&&order.includes('size'))order.splice(order.indexOf('size')+1,0,'share');
    for(const key of base.order)if(!order.includes(key))order.push(key);
    const hidden=validList(raw.hidden).filter(k=>k!=='name');
    const pinned=validList(raw.pinned).filter(k=>!hidden.includes(k));
    const widths=Object.fromEntries(COLUMN_KEYS.map(k=>[k,clampWidth(k,raw.widths?.[k])]));
    // Conservar el orden relativo y las preferencias de TREE, pero mantener IA al final
    // incluso si una distribución antigua la tenía fijada a la izquierda.
    const treeOrder=order.filter(k=>columnGroup(k)==='tree');
    return {version:1,order:[...treeOrder.filter(k=>pinned.includes(k)),...treeOrder.filter(k=>!pinned.includes(k)),'selected'],hidden,pinned,widths};
  }
  function visibleColumnKeys(layout) {return layout.order.filter(k=>!layout.hidden.includes(k));}
  function moveColumn(layout,key,target,after,isReview) {
    if(key===target||!COLUMN_KEYS.includes(key)||!COLUMN_KEYS.includes(target))return layout;
    if(!sameMoveGroup(layout,key,target))return layout;
    const order=layout.order.filter(k=>k!==key);
    order.splice(order.indexOf(target)+(after?1:0),0,key);
    return normalizeColumnLayout({...layout,order},isReview);
  }
  function changeColumnVisibility(layout,key,isReview) {
    if(key==='name'||!COLUMN_KEYS.includes(key))return layout;
    const hidden=layout.hidden.includes(key)?layout.hidden.filter(k=>k!==key):[...layout.hidden,key];
    return normalizeColumnLayout({...layout,hidden},isReview);
  }
  function changeColumnPin(layout,key,isReview) {
    if(!COLUMN_KEYS.includes(key)||layout.hidden.includes(key))return layout;
    const pinned=layout.pinned.includes(key)?layout.pinned.filter(k=>k!==key):[...layout.pinned,key];
    return normalizeColumnLayout({...layout,pinned},isReview);
  }
  function columnGeometryFor(layout,viewportWidth) {
    const keys=visibleColumnKeys(layout);
    const widths=keys.map(k=>layout.widths[k]);
    const pinnedWidth=keys.filter(k=>layout.pinned.includes(k)).reduce((n,k)=>n+layout.widths[k],0);
    // No ocultar toda la tabla en ventanas pequeñas: suspender temporalmente
    // el anclaje, sin perder la preferencia del usuario.
    const suspended=layout.pinned.length>0&&pinnedWidth+24>Math.max(0,viewportWidth-100)&&widths.reduce((n,w)=>n+w,0)+24>viewportWidth;
    const offsets={};let offset=12;
    if(!suspended)for(const key of keys)if(columnGroup(key)==='tree'&&layout.pinned.includes(key)){offsets[key]=offset;offset+=layout.widths[key];}
    const iaVisible=keys.includes('selected');
    const iaPinned=!suspended&&iaVisible&&layout.pinned.includes('selected');
    const treeCount=keys.filter(k=>columnGroup(k)==='tree').length;
    return {keys,widths,minWidth:widths.reduce((n,w)=>n+w,0)+24,offsets,suspended,treeCount,iaVisible,iaPinned};
  }
  // COLUMN_LAYOUT_MODEL_END
  const viewport=rowsHost.parentElement;
  const headerHost=document.getElementById('columnHeaders');
  const layoutDialog=document.getElementById('columnSettings');
  const layoutStatus=document.getElementById('columnLayoutStatus');
  const settingsStatus=document.getElementById('columnSettingsStatus');
  const storageKey='ansyswarden.tree.columns.v1.'+(review?'review':'explore');
  let storageAvailable=true;
  let columnLayout=defaultColumnLayout(Boolean(review));
  try {
    const saved=localStorage.getItem(storageKey);
    if(saved)columnLayout=normalizeColumnLayout(JSON.parse(saved),Boolean(review));
  } catch { storageAvailable=false; }
  let geometry;
  let resize=null, suppressMenu=false, draggedKey=null;
  for(const button of filterButtons)button.dataset.label=button.textContent.replace(/ ▾$/,'');
  function persistLayout() {
    try {localStorage.setItem(storageKey,JSON.stringify(columnLayout));storageAvailable=true;}
    catch {storageAvailable=false;}
    updateLayoutStatus();
  }
  function updateLayoutStatus() {
    const hiddenFilters=columnLayout.hidden.filter(k=>columnFilters.has(k));
    const notes=[];
    if(hiddenFilters.length)notes.push('Filtros activos en columnas ocultas: '+hiddenFilters.map(k=>filterButtons.find(b=>b.dataset.col===k).dataset.label).join(', '));
    if(columnLayout.hidden.includes(sortColumn))notes.push('Orden por columna oculta: '+filterButtons.find(b=>b.dataset.col===sortColumn).dataset.label);
    if(geometry?.suspended)notes.push('Anclaje suspendido: ventana estrecha');
    // La información de almacenamiento local se explica dentro de Columnas.
    layoutStatus.textContent=notes.join(' · ');
  }
  function applyGeometry() {
    geometry=columnGeometryFor(columnLayout,viewport.clientWidth);
    viewport.style.setProperty('--tree-columns',geometry.widths.map(n=>n+'px').join(' '));
    viewport.style.setProperty('--tree-min-width',geometry.minWidth+'px');
    viewport.style.setProperty('--decision-indent-limit',decisionIndentLimit(columnLayout.widths.state)+'px');
    // La cabecera superior comparte exactamente las pistas de la tabla.
    const treeGroup=document.getElementById('treeColumnGroup'),iaGroup=document.getElementById('iaColumnGroup');
    treeGroup.style.gridColumn='1 / span '+geometry.treeCount;
    iaGroup.hidden=!geometry.iaVisible;
    iaGroup.style.gridColumn=String(geometry.treeCount+1);
    iaGroup.style.position=geometry.iaPinned?'sticky':'relative';
    iaGroup.style.right=geometry.iaPinned?'12px':'auto';
    iaGroup.style.zIndex=geometry.iaPinned?'3':'auto';
    // Reglas por clave fija, nunca por índice visible ni por contenido de una ruta.
    document.getElementById('columnGeometry').textContent=Object.entries(geometry.offsets).map(([key,left])=>
      '#columnHeaders>[data-col="'+key+'"],.content>[data-col="'+key+'"]{position:sticky;left:'+left+'px;z-index:3;align-self:stretch;display:flex;align-items:center;background:#202020;box-shadow:1px 0 #444}' +
      '.content>[data-col="'+key+'"]:not([data-col="name"]){justify-content:'+(key==='selected'?'center':key==='state'?'flex-start':'flex-end')+'}' +
      '.row:hover .content>[data-col="'+key+'"]{background:#262626}' +
      (key==='name'?
        '#columnHeaders>[data-col="name"]{background:#202020;box-shadow:none}' +
        '#columnHeaders>[data-col="name"][aria-pressed="true"]{background:#363024}' +
        '.row .content>[data-col="name"],.row:hover .content>[data-col="name"]{background:var(--row-bg);box-shadow:none}' : '')).join('\n')+(geometry.iaPinned?
      '#columnHeaders>[data-col="selected"],.content>[data-col="selected"]{position:sticky;right:12px;z-index:4;align-self:stretch;display:flex;align-items:center;justify-content:center;box-shadow:inset 1px 0 #74608d}'+
      '.row .content>[data-col="selected"]{background:var(--row-bg)}' : '');
    for(const button of filterButtons)button.classList.toggle('pinned-column',button.dataset.col==='selected'?geometry.iaPinned:Object.prototype.hasOwnProperty.call(geometry.offsets,button.dataset.col));
    updateLayoutStatus();
  }
  function applyColumnLayout(save=true) {
    const buttonsByKey=new Map(filterButtons.map(b=>[b.dataset.col,b]));
    for(const key of columnLayout.order){
      const button=buttonsByKey.get(key);
      button.hidden=columnLayout.hidden.includes(key);
      headerHost.append(button);
    }
    // El selector [hidden] evita que una regla sticky muestre una cabecera oculta.
    applyGeometry();updateHeaders();
    if(save)persistLayout();
    render();
    if(layoutDialog.open)renderSettings();
  }
  function moveByStep(key,delta) {
    const group=visibleColumnKeys(columnLayout).filter(k=>sameMoveGroup(columnLayout,k,key));
    const index=group.indexOf(key),target=group[index+delta];
    if(!target)return;
    columnLayout=moveColumn(columnLayout,key,target,delta>0,Boolean(review));
    applyColumnLayout();
  }
  function toggleVisible(key) {
    columnLayout=changeColumnVisibility(columnLayout,key,Boolean(review));
    applyColumnLayout();
  }
  function togglePinned(key) {
    columnLayout=changeColumnPin(columnLayout,key,Boolean(review));
    applyColumnLayout();
  }
  function focusSetting(key,action) {
    const row=document.querySelector('[data-setting-key="'+key+'"]');
    const control=row?.querySelector('[data-setting="'+action+'"]');
    (control&&!control.disabled?control:row?.querySelector('button:not(:disabled),input:not(:disabled)'))?.focus();
  }
  function renderSettings() {
    const list=document.getElementById('columnSettingsList');list.replaceChildren();
    for(const key of columnLayout.order){
      if(key===columnLayout.order[0]||key==='selected'){
        const heading=document.createElement('div');heading.className='column-settings-group'+(key==='selected'?' ia':'');
        heading.textContent=key==='selected'?'IA · Selección':'TREE · Inventario local';list.append(heading);
      }
      const row=document.createElement('div');row.className='column-settings-row';row.dataset.settingKey=key;
      const visible=document.createElement('input');visible.type='checkbox';visible.checked=!columnLayout.hidden.includes(key);visible.disabled=key==='name';
      const label=document.createElement('strong');label.textContent=filterButtons.find(b=>b.dataset.col===key).dataset.label;
      visible.setAttribute('aria-label','Mostrar '+label.textContent);
      visible.onchange=()=>{toggleVisible(key);focusSetting(key,'visibility');};
      visible.dataset.setting='visibility';
      row.append(visible,label);
      const group=visibleColumnKeys(columnLayout).filter(k=>sameMoveGroup(columnLayout,k,key)), index=group.indexOf(key);
      const add=(title,fn,disabled=false)=>{const b=document.createElement('button');b.type='button';b.textContent=title;b.disabled=disabled;b.onclick=fn;row.append(b);};
      add('←',()=>{moveByStep(key,-1);focusSetting(key,'left');},index<=0);
      row.lastChild.dataset.setting='left';
      row.lastChild.setAttribute('aria-label','Mover '+label.textContent+' a la izquierda');
      add('→',()=>{moveByStep(key,1);focusSetting(key,'right');},index<0||index>=group.length-1);
      row.lastChild.dataset.setting='right';
      row.lastChild.setAttribute('aria-label','Mover '+label.textContent+' a la derecha');
      add(columnLayout.pinned.includes(key)?'Desfijar':'Fijar',()=>{togglePinned(key);focusSetting(key,'pin');},!visible.checked);
      row.lastChild.dataset.setting='pin';
      list.append(row);
    }
    settingsStatus.textContent=storageAvailable?'Preferencias locales del navegador. Para reutilizar en otro HTML, guarda el JSON.':'El navegador no permite guardar preferencias aquí. Usa el JSON.';
  }
  document.getElementById('configureColumns').onclick=()=>{menu.hidden=true;renderSettings();layoutDialog.showModal();};
  document.getElementById('closeColumnSettings').onclick=()=>layoutDialog.close();
  document.getElementById('resetColumns').onclick=()=>{columnLayout=defaultColumnLayout(Boolean(review));applyColumnLayout();};
  document.getElementById('exportColumns').onclick=()=>{
    const blob=new Blob([JSON.stringify({schema:'ansyswarden.tree-columns.v1',layout:columnLayout},null,2)+'\n'],{type:'application/json'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='ansyswarden-columnas.json';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const importFile=document.getElementById('importColumnsFile');
  document.getElementById('importColumns').onclick=()=>importFile.click();
  importFile.onchange=async()=>{
    const file=importFile.files?.[0];importFile.value='';
    if(!file)return;
    try{
      if(file.size>65536)throw new Error('Archivo demasiado grande');
      const data=JSON.parse(await file.text());
      if(data?.schema!=='ansyswarden.tree-columns.v1'||data.layout?.version!==1||!Array.isArray(data.layout.order))throw new Error('Formato de columnas no válido');
      columnLayout=normalizeColumnLayout(data.layout,Boolean(review));applyColumnLayout();
      settingsStatus.textContent='Distribución recuperada. La selección y los filtros no se han modificado.';
    }catch(error){settingsStatus.textContent='No se ha cargado la distribución: '+error.message;}
  };
  // Mover y redimensionar son gestos distintos: el borde derecho solo cambia ancho.
  function clearDropMarkers(){for(const b of filterButtons)b.classList.remove('drop-before','drop-after');}
  function finishResize(button,event,cancelled=false){
    if(resize?.button!==button)return;
    if(cancelled)columnLayout.widths[resize.key]=resize.width;
    resize=null;button.draggable=columnGroup(button.dataset.col)==='tree';applyGeometry();if(!cancelled)persistLayout();
    if(button.hasPointerCapture(event.pointerId))button.releasePointerCapture(event.pointerId);
    setTimeout(()=>suppressMenu=false,0);
  }
  for(const button of filterButtons){
    button.draggable=columnGroup(button.dataset.col)==='tree';
    button.title=button.draggable?'Arrastra para mover dentro de TREE; borde derecho para ajustar ancho; clic para filtrar':'IA permanece a la derecha; borde para ajustar ancho; clic para filtrar';
    button.addEventListener('pointermove',event=>{
      button.style.cursor=resize||button.getBoundingClientRect().right-event.clientX<8?'col-resize':'grab';
      if(resize?.button!==button)return;
      columnLayout.widths[resize.key]=clampWidth(resize.key,resize.width+event.clientX-resize.start);
      applyGeometry();
    });
    button.addEventListener('pointerdown',event=>{
      if(event.button!==0||button.getBoundingClientRect().right-event.clientX>=8)return;
      resize={button,key:button.dataset.col,width:columnLayout.widths[button.dataset.col],start:event.clientX};
      button.draggable=false;suppressMenu=true;button.setPointerCapture(event.pointerId);event.preventDefault();
    });
    button.addEventListener('pointerup',event=>finishResize(button,event));
    button.addEventListener('pointercancel',event=>finishResize(button,event,true));
    button.addEventListener('lostpointercapture',event=>finishResize(button,event,true));
    button.addEventListener('dragstart',event=>{
      if(resize||columnGroup(button.dataset.col)!=='tree'){event.preventDefault();return;}
      draggedKey=button.dataset.col;menu.hidden=true;button.classList.add('drag-source');
      event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',draggedKey);
    });
    button.addEventListener('dragover',event=>{
      if(!draggedKey||draggedKey===button.dataset.col)return;
      clearDropMarkers();
      if(!sameMoveGroup(columnLayout,draggedKey,button.dataset.col))return;
      event.preventDefault();event.dataTransfer.dropEffect='move';
      const rect=button.getBoundingClientRect();
      button.classList.add(event.clientX>rect.left+rect.width/2?'drop-after':'drop-before');
    });
    button.addEventListener('dragleave',()=>button.classList.remove('drop-before','drop-after'));
    button.addEventListener('drop',event=>{
      if(!draggedKey||!sameMoveGroup(columnLayout,draggedKey,button.dataset.col))return;
      event.preventDefault();
      const rect=button.getBoundingClientRect();
      columnLayout=moveColumn(columnLayout,draggedKey,button.dataset.col,event.clientX>rect.left+rect.width/2,Boolean(review));
      draggedKey=null;for(const b of filterButtons)b.classList.remove('drag-source');
      clearDropMarkers();suppressMenu=true;applyColumnLayout();setTimeout(()=>suppressMenu=false,0);
    });
    button.addEventListener('dragend',()=>{
      draggedKey=null;button.classList.remove('drag-source');clearDropMarkers();
      suppressMenu=true;setTimeout(()=>suppressMenu=false,0);
    });
    button.onclick=()=>{if(!suppressMenu&&!draggedKey)openMenu(button);};
  }
  if(typeof ResizeObserver==='function')new ResizeObserver(()=>applyGeometry()).observe(viewport);
  else window.addEventListener('resize',applyGeometry);
  // Aplicar la distribución inicial sin tocar filtros, decisiones o selección.
  for(const key of columnLayout.order){const b=filterButtons.find(x=>x.dataset.col===key);b.hidden=columnLayout.hidden.includes(key);headerHost.append(b);}
  applyGeometry();
  document.getElementById('clearColumnFilters').onclick=()=>{columnFilters.clear();search.value='';filter.value='all';activityFilter.value='all';sortColumn='size';sortDirection=-1;collapsed.clear();updateHeaders();refreshRows();menu.hidden=true;};
  document.addEventListener('keydown',e=>{if(e.key==='Escape')menu.hidden=true;});
  document.addEventListener('click',e=>{if(!menu.contains(e.target)&&!e.target.closest('#columnHeaders'))menu.hidden=true;});
  updateHeaders();

  // Solo se crean como máximo 400 filas al abrir. Más filas se solicitan
  // explícitamente. El árbol completo sigue disponible en el índice.
  try { refreshReviewButtons(); computeMatches(); render(); }
  catch (error) {
    rowsHost.textContent = 'Error al renderizar el árbol: ' + String(error);
    status.textContent = 'Error en el visor';
  }
})();
</script>
</body>
</html>`);
    output.end();
    await completion;
    if (options.review) {
      await link(tempPath, outputPath); // Publicación exclusiva: no reemplaza un HTML existente.
      await rm(tempPath).catch(() => undefined);
    } else await rename(tempPath, outputPath);
    return outputPath;
  } catch (error) {
    output.destroy();
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readIndex(
  indexPath: string,
  visitor: (record: TreeIndexRecord) => void | Promise<void>,
  digest?: Hash,
): Promise<void> {
  const input = createReadStream(indexPath, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    digest?.update(line + '\n');
    if (!line.trim()) continue;
    await visitor(JSON.parse(line) as TreeIndexRecord);
  }
}

function safeScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
