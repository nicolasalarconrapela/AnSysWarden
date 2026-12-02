# PC: consolidación Dust → inventario → Tree

## Decisión

El comando canónico del PC es `./ansys dust scan <ruta>`.
Realiza un recorrido nativo exhaustivo y genera un índice JSONL de archivos y
carpetas. No depende de que el ejecutable externo `dust` enumere todos los
archivos. El inventario conserva tamaños lógicos y las tres marcas de tiempo
en la medida en que el sistema de archivos las proporcione.

`./ansys dust inventory <ruta>` se mantiene como alias compatible del nuevo
comando de captura. La salida original de Dust destinada al backend y a la IA
sigue disponible con `./ansys dust scan <ruta> --legacy`, o indicando las
opciones históricas `--depth`, `--min-size`, `--full`,
`--ai-depth` o `--ai-max-entries`.

**Cambio de comportamiento deliberado:** `dust scan <ruta>` sin opciones
ahora captura inventario completo. Los consumidores que dependan del JSON
antiguo `ansyswarden.scan.v1` deben usar `--legacy`.

## Persistencia y cobertura

- Índice `ansyswarden.tree-index.v1` (JSONL), sin migración destructiva.
- Metadatos de Tree originales (`<id>.meta.json` y puntero `latest.json`).
- Manifiesto derivado `ansyswarden.inventory-manifest.v1` en
  `.ansyswarden/tree/manifests/<id>.json`.
- Informes derivados de edad, actividad y espacio asignado en archivos
  separados. Ninguna clasificación de IA altera el índice.
- `status: COMPLETE` significa que el recorrido terminó con cero errores
  reportados, no que el tamaño físico se haya medido completamente. Los
  errores de lectura marcan `status: PARTIAL`.
- `space.allocated`: `COMPLETE`, `PARTIAL`, `SKIPPED` o `UNAVAILABLE`.
  `UNAVAILABLE` no es cero bytes; `--strict` permite señalar esa situación.
- `atime` no demuestra uso humano, y `birthtime` tiene semántica variable
  según sistema operativo y sistema de archivos.
- El espacio asignado no debe interpretarse como espacio recuperable.

El inventario y el HTML no borran ni modifican archivos del usuario. Las
rutas inaccesibles se registran como errores, no se ocultan como ausencia.

## Tree: visualización independiente

```bash
./ansys tree view --latest --out ultimo.html
./ansys tree view --scan-id tree-YYYYMMDDHHMMSS-xxxxxxxx --out antiguo.html
./ansys tree view --index "/ruta/escaneo.jsonl" --out indice.html
./ansys tree export --latest --format html --out ultimo.html
./ansys tree view --scan "data/pc-tree-fixture" --no-allocated --out nuevo.html
```

`tree view --scan` solicita al subsistema Dust el mismo snapshot completo.
`tree scan`, `tree age`, `tree activity`, `tree allocated` y
`tree html` permanecen como entradas de compatibilidad.
La implementación de análisis se aloja bajo `src/dust/analysis`; los archivos
antiguos `src/tree/tree-*.ts` reexportan sus APIs originales.

## Comandos recomendados de validación (ejecución manual)

```bash
npm run typecheck
./node_modules/.bin/tsx src/tests/pc-dust-scan-contract-cli.ts
./node_modules/.bin/tsx src/tests/pc-inventory-boundary-cli.ts
node data/generate-pc-fixtures.mjs
./ansys dust scan "data/pc-tree-fixture" --no-allocated --html inventario.html
./ansys tree view --latest --out ultimo.html
./ansys tree view --scan "data/pc-tree-fixture" --no-allocated --out nuevo.html
```

Los datos de prueba esperan **19 archivos, 22 carpetas (incluida la raíz),
41 entradas y cero errores**. Comprobar también las tres marcas de tiempo y
que no se dupliquen los recuentos.

Estos comandos generan índices e informes locales; deben ejecutarse
únicamente en un entorno de prueba. No se ejecutaron desde la integración
GitHub del cambio.

## FASE 04.A · Revisión humana de Tree antes del envío a IA

`./ansys tree ai-preview --latest --out revision_ia.html` lee el índice
JSONL y construye una selección limitada de resúmenes de carpetas sin un
segundo escaneo. Un HTML local muestra las rutas reales para que una persona
compruebe las propuestas; **no debe publicarse ni enviarse a terceros**.

La exportación del navegador solo incluye IDs aleatorios y estadísticas
sin nombres ni rutas. El PC conserva un mapa privado por vista previa en
`.ansyswarden/tree/ai-review/`; no se modifica el JSONL, el manifiesto ni
el puntero `latest`. Se bloquean errores, enlaces simbólicos, marcadores
`KEEP` y ubicaciones personales conocidas.

**Límites:** las fichas de esta fase son preparatorias y no siguen todavía
el contrato `ansyswarden.ai-job.v1` del móvil. El transporte real, su
validación criptográfica/autorización y los resultados IA se incorporarán
en una fase posterior. Aprobar una ficha **no autoriza envío ni borrado**.

## Revisión priorizada en Tree · FASE 04.A.1

```bash
./ansys tree ai-preview --latest --out revision_ia_03.html
```

El comando abre **el mismo visor de columnas de Tree**, no un visor de
tarjetas. Por defecto muestra las ramas pendientes. Los accesos rápidos
**Revisar / Autónomo / Todo** distinguen el trabajo pendiente del resuelto.
Autónomo incluye protección; no significa autorización de borrado.

Las reglas locales se heredan hacia abajo. Una excepción protegida en
una rama de caché o un error impide resolver íntegramente esa rama.
Los padres muestran la cuenta de pendientes y conservan la jerarquía.
Los grupos virtuales no se incluyen en los contadores globales.

Cada cabecera permite ordenar entre hermanos y combinar filtros:
nombre, tamaños y unidades, fechas, tipo/extensión, decisión, origen y
selección IA. Las columnas tienen cabecera fija y permiten ajustar anchuras.
Los padres que solo aportan contexto no son seleccionables al filtrar.

Solo pueden seleccionarse carpetas pendientes con una ficha preparada y
sin descendientes autónomos o protegidos. Se priorizan esas carpetas
dentro del límite de 60 fichas; todas las entradas siguen visibles en Tree.
La selección múltiple se limita a filas realmente mostradas en la página
actual. No se permite seleccionar simultáneamente padre e hijo.

La exportación contiene IDs y perfiles agregados, sin rutas ni nombres.
Puede recuperarse explícitamente en la misma vista y captura mediante su
JSON exportado; se comprueba la huella SHA-256 de los registros JSONL
(normalizando saltos de línea) y los perfiles. Si cambia la captura,
se exige una revisión nueva. No se reutiliza automáticamente una aprobación
en capturas diferentes. La huella no acredita que el disco en vivo siga igual.

No hay comunicación de red, inferencia ni borrado. El HTML y el mapa
privado permanecen en el PC; **no compartir ni subir a Git**.
