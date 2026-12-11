import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AI_REVIEW_SCHEMA, buildAiReview } from '../../src/tree/ai-review';
import { saveAiReview } from '../../src/tree/ai-review-html';
import { decideReview, effectiveReview } from '../../src/tree/review-state';
import { TREE_INDEX_SCHEMA, type TreeIndexRecord, type TreeScanMetadata } from '../../src/core/inventory/tree-types';

async function main(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'ansys-tree-ai-review-'));
  const root = join(dir, 'inventario');
  const input = join(dir, 'test.jsonl');
  const record = (path: string, type: 'directory' | 'file', depth: number, sizeBytes = 0): TreeIndexRecord => ({
    record: 'entry', path, name: path.split(/[\\/]/).pop() || path,
    type, depth, sizeBytes, mtimeMs: 1_700_000_000_000, atimeMs: 1_700_000_000_000,
  });
  const build = join(root, 'build');
  const backup = join(root, 'backups');
  const keep = join(root, 'cache-KEEP-important');
  const data: TreeIndexRecord[] = [
    record(root, 'directory', 0),
    record(build, 'directory', 1),
    record(join(build, '<img src=x onerror=alert(1)>.class'), 'file', 2, 20),
    { record: 'directory-summary', path: build, sizeBytes: 20, files: 1, directories: 0, errors: 0 },
    record(backup, 'directory', 1),
    record(join(backup, 'unique.txt'), 'file', 2, 50),
    { record: 'directory-summary', path: backup, sizeBytes: 50, files: 1, directories: 0, errors: 0 },
    record(keep, 'directory', 1),
    record(join(keep, 'cache.bin'), 'file', 2, 30),
    { record: 'directory-summary', path: keep, sizeBytes: 30, files: 1, directories: 0, errors: 0 },
    { record: 'directory-summary', path: root, sizeBytes: 100, files: 3, directories: 3, errors: 0 },
  ];
  const metadata: TreeScanMetadata = {
    schema: TREE_INDEX_SCHEMA, id: 'tree-20261126080000-' + randomUUID().slice(0,8),
    createdAt: new Date(1_700_000_000_000).toISOString(),
    rootPath: root, indexPath: input, computer: 'fixture', platform: 'test',
    entries: 7, files: 3, directories: 4, symlinks: 0, others: 0, errors: 0, sizeBytes: 100,
  };
  try {
    await writeFile(input, data.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');

    const review = await buildAiReview(metadata);
    assert.equal(review.schema, AI_REVIEW_SCHEMA);
    assert.equal(review.totalDirectories, 4);
    assert.equal(review.totalFiles, 3);
    assert.equal(review.shown, 3);
    assert.equal(review.omitted, 0);
    assert.equal(review.complete, true);
    assert.equal(review.folders.find(f => f.relativePath === 'build')?.eligible, true);
    assert.equal(review.folders.find(f => f.relativePath === 'build')?.profile.folderKind, 'compilacion');
    assert.deepEqual(review.folders.find(f => f.relativePath === 'build')?.profile.extensions,
      [{ extension: 'binarios', files: 1, bytes: 20 }]);
    assert.equal(review.folders.find(f => f.relativePath === 'build')?.profile.newestMtimeMs, 1_700_000_000_000);
    assert.equal(review.folders.find(f => f.relativePath === 'backups')?.eligible, false);
    assert.equal(review.folders.find(f => f.relativePath === 'cache-KEEP-important')?.eligible, false);
    assert.ok(review.folders.every(f => /^[0-9a-f-]{36}$/.test(f.id)));

    const privateDir = join(dir, 'private-maps');
    const generatedHtml = join(dir, 'unified.html');
    const saved = await saveAiReview(review, metadata, generatedHtml, privateDir);
    const html = await readFile(saved.htmlPath, 'utf8');
    assert.match(review.indexDigest, /^[a-f0-9]{64}$/);
    const map = JSON.parse(await readFile(saved.privateMapPath, 'utf8'));
    assert.equal(map.indexDigest, review.indexDigest);
    assert.deepEqual(map.folders[0].profile, review.folders[0].profile);
    assert.ok(html.includes('connect-src \'none\''));
    assert.ok(html.includes('requiresSeparateSendConfirmation:true'));
    assert.ok(html.includes('no se ha enviado nada'));
    assert.ok(html.includes('id="columnHeaders"'));
    assert.ok(html.includes('id="reviewPending"'));
    assert.ok(html.includes('id="reviewAuto"'));
    assert.ok(html.includes('id="restoreReview"'));
    assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
    assert.ok(!html.includes('class="card"'));
    assert.ok(html.includes('renderedIds'));
    assert.ok(html.includes('id="configureColumns"'));
    assert.ok(html.includes('id="columnSettings"'));
    assert.ok(html.includes('id="columnGeometry"'));
    const layoutSource = html.split('// COLUMN_LAYOUT_MODEL_BEGIN')[1]?.split('// COLUMN_LAYOUT_MODEL_END')[0];
    assert.ok(layoutSource, 'El modelo de columnas debe estar en el visor generado');
    // El modelo puro es el mismo JavaScript que utiliza el navegador.
    // No requiere DOM, red, dispositivos ni acceso a archivos personales.
    const model = new Function(layoutSource + '\nreturn {defaultColumnLayout,normalizeColumnLayout,visibleColumnKeys,moveColumn,changeColumnVisibility,changeColumnPin,columnGeometryFor,clampWidth,logicalShare,formatLogicalShare,decisionIndentLimit};')();
    const initial = model.defaultColumnLayout(true);
    assert.deepEqual(initial.order.slice(0, 4), ['name','state','origin','size']);
    assert.equal(initial.order.at(-1),'selected');
    assert.equal(model.defaultColumnLayout(false).order[1], 'size');
    const moved = model.moveColumn(initial, 'share', 'state', false, true);
    assert.deepEqual(moved.order.slice(0, 4), ['name','share','state','origin']);
    assert.equal(model.moveColumn(initial,'selected','state',false,true),initial);
    assert.equal(model.moveColumn(initial,'size','selected',true,true),initial);
    const pinned = model.changeColumnPin(moved, 'state', true);
    assert.deepEqual(pinned.order.slice(0, 2), ['name','state']);
    assert.equal(model.moveColumn(initial,'size','name',false,true), initial);
    const hidden = model.changeColumnVisibility(pinned, 'state', true);
    assert.ok(!model.visibleColumnKeys(hidden).includes('state'));
    assert.ok(!hidden.pinned.includes('state'));
    assert.ok(model.visibleColumnKeys(model.changeColumnVisibility(hidden,'state',true)).includes('state'));
    assert.equal(model.changeColumnVisibility(initial,'name',true), initial);
    const corrupt = model.normalizeColumnLayout({
      version:1, order:['size','size','unknown'], hidden:['name','size'],
      pinned:['size','name'], widths:{name:1,size:99999,state:'invalid'},
    }, true);
    assert.equal(new Set(corrupt.order).size,11);
    assert.equal(corrupt.widths.name,160);
    assert.equal(corrupt.widths.size,1200);
    assert.ok(!corrupt.hidden.includes('name'));
    assert.ok(!corrupt.pinned.includes('size'));
    const wide = model.columnGeometryFor(pinned,1600);
    assert.equal(wide.offsets.name,12);
    assert.equal(wide.offsets.state,352);
    const narrow = model.columnGeometryFor(pinned,350);
    assert.equal(narrow.suspended,true);
    assert.deepEqual(narrow.offsets,{});
    assert.equal(model.columnGeometryFor({...initial,pinned:initial.order},500).suspended,true);
    assert.deepEqual(model.normalizeColumnLayout(JSON.parse(JSON.stringify(moved)),true),moved);
    assert.ok(html.includes('data-col="share"'));
    assert.ok(!html.includes("row.append(bar, content)"));
    assert.equal(model.logicalShare(5,10),50);
    assert.equal(model.logicalShare(0,10),0);
    assert.equal(model.logicalShare(0,0),null);
    assert.equal(model.logicalShare(5,10,true),null);
    assert.equal(model.logicalShare(11,10),null);
    assert.equal(model.formatLogicalShare(0.001),'<0,01 %');
    const migrated = model.normalizeColumnLayout({
      version:1, order:['name','state','size','origin'], hidden:['origin'],
      pinned:['name'], widths:{name:300,size:150},
    }, true);
    assert.deepEqual(migrated.order.slice(0,5), ['name','state','size','share','origin']);
    assert.equal(migrated.widths.name,300);
    assert.ok(migrated.hidden.includes('origin'));
    assert.equal(model.defaultColumnLayout(true).order.length,11);
    // La sangría de Decisión se adapta a la anchura sin cambiar la clasificación.
    assert.equal(model.defaultColumnLayout(true).widths.state,260);
    assert.equal(model.decisionIndentLimit(260),114);
    assert.equal(model.decisionIndentLimit(180),34);
    assert.equal(model.decisionIndentLimit(70),0);
    assert.equal(model.normalizeColumnLayout({...initial,widths:{state:180}},true).widths.state,180);
    assert.ok(html.includes('decisionCell.style.setProperty(\'--decision-indent\',Math.min(depth,40)*18'));
    assert.ok(html.includes('var(--decision-indent-limit,0px)'));
    assert.ok(html.includes('decisionLabel.textContent'));

    assert.equal(model.moveColumn(initial,'share','state',false,true).order[1],'share');
    assert.ok(model.changeColumnVisibility(initial,'share',true).hidden.includes('share'));

    assert.ok(html.includes('ansyswarden.tree.columns.v1.'));
    assert.ok(html.includes('ansyswarden.tree-columns.v1'));
    const browserScript = html.match(/<script>\s*([\s\S]*?)<\/script>/)?.[1];
    assert.ok(browserScript);
    assert.doesNotThrow(() => new Function(browserScript));

    // Proyección de revisión: contar decisiones, no cada padre e hijo.
    const presentationSource=html.split('// REVIEW_PRESENTATION_MODEL_BEGIN')[1]?.split('// REVIEW_PRESENTATION_MODEL_END')[0];
    assert.ok(presentationSource);
    const presentationModel=new Function(presentationSource+'\nreturn buildReviewPresentation;')();
    const row=(p:number,t:number,n:string,sz:number,own:number)=>[p,t,n,sz,0,null,null,null,own];
    const sample=[
      row(-1,0,'root',100,0),row(0,0,'build',40,0),row(1,0,'classes',40,0),row(2,1,'App.class',40,0),
      row(0,0,'mixed',50,0),row(4,0,'node_modules',30,1),row(5,1,'a.js',30,1),
      row(4,1,'KEEP',10,2),row(4,1,'unknown',10,0),row(0,0,'empty',0,0),
      row(0,0,'cache',10,1),row(10,1,'KEEP',10,2),row(0,4,'error',0,0),
    ];
    const effective=[0,0,0,0,0,1,1,2,0,0,0,2,0], protectedCounts=[2,0,0,0,1,0,0,1,0,0,1,1,0];
    const result=presentationModel(sample,effective,protectedCounts,new Set([1,2]),true);
    assert.deepEqual([...result.state.slice(0,sample.length)],[3,0,4,4,3,1,1,2,0,5,0,2,0]);
    assert.deepEqual(result.counts,{review:4,auto:5,context:2,covered:2,empty:1,protected:2});
    assert.equal(result.units[0],4);
    assert.equal(result.owner[3],1);
    const incomplete=presentationModel(sample,effective,protectedCounts,new Set(),false);
    assert.equal(incomplete.state[9],0);
    assert.equal(incomplete.counts.covered,0);
    assert.deepEqual(model.visibleColumnKeys(model.defaultColumnLayout(true)),['name','state','size','share','selected']);
    assert.equal(model.visibleColumnKeys(model.defaultColumnLayout(false)).length,11);
    assert.equal(model.visibleColumnKeys(model.normalizeColumnLayout({...model.defaultColumnLayout(true),hidden:[]},true)).length,11);
    assert.ok(html.includes('id="advancedOptions"'));
    assert.ok(html.includes('id="selectionActions" hidden'));
    assert.ok(html.includes('id="aiAvailable"'));
    // Los dos bloques comparten las columnas existentes. IA no se intercala en TREE.
    const oldLayout={...initial,order:['selected','name','state','origin','size','share','allocated','modified','created','accessed','type'],
      pinned:['selected','name'],widths:{...initial.widths,selected:123}};
    const grouped=model.normalizeColumnLayout(oldLayout,true);
    assert.deepEqual(grouped.order,initial.order);
    assert.deepEqual(grouped.hidden,initial.hidden);
    assert.equal(grouped.widths.selected,123);
    const groupedGeometry=model.columnGeometryFor(grouped,1600);
    assert.equal(groupedGeometry.treeCount,4);
    assert.equal(groupedGeometry.iaVisible,true);
    assert.equal(groupedGeometry.iaPinned,true);
    assert.equal(groupedGeometry.offsets.name,12);
    assert.equal(groupedGeometry.offsets.selected,undefined);
    const withoutIA=model.columnGeometryFor(model.changeColumnVisibility(grouped,'selected',true),1600);
    assert.equal(withoutIA.iaVisible,false);
    assert.equal(withoutIA.iaPinned,false);
    assert.equal(withoutIA.treeCount,4);
    const smallViewport=model.columnGeometryFor(grouped,300);
    assert.equal(smallViewport.suspended,true);
    assert.equal(smallViewport.iaPinned,false);
    assert.equal(model.columnGeometryFor({...grouped,widths:{...grouped.widths,state:300}},1600).minWidth,groupedGeometry.minWidth+40);
    assert.ok(html.includes('id="treeColumnGroup"'));
    assert.ok(html.includes('id="iaColumnGroup"'));
    assert.ok(html.includes('column-header-stack'));



    const auto = decideReview(join(root, 'node_modules'), 0);
    assert.equal(auto[0], 1);
    assert.equal(decideReview(join(root,'node_modules','lib'), 0, auto)[1], 2);
    assert.equal(decideReview(join(root,'node_modules','KEEP.txt'), 1, auto)[0], 2);
    assert.equal(decideReview(join(root,'node_modules','KEEP','child.bin'), 1)[0], 2);
    assert.equal(effectiveReview(1,0,1), 0);
    assert.equal(effectiveReview(2,1,0), 0);
    assert.equal(effectiveReview(1,0,0), 1);
    assert.ok(!html.includes('fetch('));
    assert.ok(!html.includes('XMLHttpRequest'));

    // Volver a usar el mismo nombre no debe sustituir el HTML anterior.
    const existingHtml = join(dir, 'revision_ia.html');
    const secondHtml = join(dir, 'revision_ia_02.html');
    const mapsBeforeCollision = await readdir(privateDir);
    await writeFile(existingHtml, 'REVISION ANTERIOR, NO BORRAR', 'utf8');
    await writeFile(secondHtml, 'REVISION DOS, NO BORRAR', 'utf8');
    await assert.rejects(
      saveAiReview(review, metadata, existingHtml, privateDir),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /Ya existe el archivo de revisión/);
        assert.match(error.message, /revision_ia_03\.html/);
        assert.match(error.message, /No se ha enviado ningún dato/);
        return true;
      },
    );
    assert.equal(await readFile(existingHtml, 'utf8'), 'REVISION ANTERIOR, NO BORRAR');
    assert.equal(await readFile(secondHtml, 'utf8'), 'REVISION DOS, NO BORRAR');
    assert.deepEqual(await readdir(privateDir), mapsBeforeCollision, 'No debe crear un mapa privado adicional');

    // La captura de un vínculo o error debe impedir la aprobación global.
    const withError: TreeIndexRecord[] = data.slice(0, -1).concat([
      { record: 'error', path: join(root, 'no-access'), name: 'no-access', depth: 1, code: 'EACCES', message: 'denied' },
      { record: 'directory-summary', path: root, sizeBytes: 100, files: 3, directories: 3, errors: 1 },
    ]);
    await writeFile(input, withError.map(x => JSON.stringify(x)).join('\n') + '\n', 'utf8');
    const partial = await buildAiReview({ ...metadata, errors: 1 });
    assert.equal(partial.complete, false);
    assert.ok(partial.folders.every(f => !f.eligible));

    await assert.rejects(buildAiReview(metadata), /no coinciden/);

    // La revisión anterior no puede publicarse sobre un índice cambiado.
    await assert.rejects(saveAiReview({ ...review, previewId: randomUUID() }, metadata, join(dir, 'stale.html'), privateDir), /captura cambió/);
    // La prueba de escapado HTML se realiza sobre el visor unificado anterior.

    console.log('✓ [PASS] Tree -> revisión humana unificada: reglas, herencia, protección, captura y HTML sin red');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
main().catch(error => {
  console.error('✗ [FAIL] Tree AI human review:', error);
  process.exitCode = 1;
});
