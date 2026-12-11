# 03 · Tree y visor HTML

**Para qué sirve:** verificar reglas de Tree y la representación de una
captura en el navegador.

La prueba automática existente (`tree-policy-cli.ts`) valida **políticas
de Tree**, **NO** la apariencia de HTML. La auditoría visual sigue pendiente
hasta revisarla con un navegador.

```bash
./ansys test tree
./ansys tree view --latest --out "tests/resultados/03-visor-html/visor_prueba.html"
./ansys tree show --depth 8 --files
```

## Comprobación visual manual

- [ ] Aparecen los archivos y carpetas de la fixture, incluidas las vacías.
- [ ] Los nombres con espacios, tildes y ñ se muestran completos.
- [ ] Tamaños y fechas legibles, sin superposiciones ni columnas cortadas.
- [ ] Se puede expandir y contraer, conservando la navegación.
- [ ] El HTML y el árbol de terminal representan la misma captura.
- [ ] Un nombre con `KEEP` se muestra sin recomendar borrado.
- [ ] Consultar `--latest` no dispara un segundo escaneo.

Puedes guardar el HTML aquí, pero sigue siendo un resultado **local** y
**no versionado**. Si necesitas mantener varios resultados, utiliza un nombre
que incluya el identificador de la captura. Los índices originales siguen en
`.ansyswarden/tree/scans/`.

## FASE 04.A · Puerta de revisión humana antes de Gemma

```bash
# Prueba sintética sin red ni archivos personales:
./node_modules/.bin/tsx tests/03-visor-html/tree-ai-review-cli.ts

# Genera revisión offline de la captura Tree guardada:
./ansys tree ai-preview --latest --out revision_ia.html
```

Si `revision_ia.html` ya existe, AnSysWarden **no lo sobrescribe**.
Abre la revisión anterior o crea otra utilizando un nombre distinto:

```bash
./ansys tree ai-preview --latest --out revision_ia_02.html
```

Si ese nombre también existe, el error propondrá el siguiente disponible
sin eliminar ninguno. Las rutas de salida deben conservarse en el PC.

Abre `revision_ia.html`. Valida que aparezcan carpetas conocidas, bloqueos
de `backups` y `KEEP`, recuentos y limitación a 60 carpetas. No hay selección
automática. Marca únicamente carpetas revisables, pulsa «Mostrar JSON» y
comprueba que el JSON **no incluya rutas ni nombres** antes de exportarlo.

**Importante:** el HTML sí contiene rutas reales y no debe compartirse. El JSON
descargado sigue siendo una **propuesta para revisión posterior**, sin red ni
permiso de borrado. Si hay errores en la captura, ninguna carpeta es aprobable.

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

### Validación manual de la tabla

- [ ] Se abre en modo Revisar y se distinguen los autónomos y protegidos.
- [ ] Una excepción KEEP bajo node_modules bloquea la rama completa.
- [ ] Los filtros de cabecera se combinan y mantienen padres de contexto.
- [ ] Ordenar por tamaño no separa padres de hijos.
- [ ] Seleccionar filas elegibles, cambiar filtros y comprobar que la selección permanece.
- [ ] No seleccionar una carpeta y sus descendientes a la vez.
- [ ] Exportar, desmarcar, recuperar el JSON de esta misma vista.
- [ ] Rechazar un JSON modificado o perteneciente a otra vista.
- [ ] Conservar un HTML existente (usar otro nombre).
- [ ] Confirmar que no hay peticiones de red ni modificación del índice.

## Personalizar columnas · FASE 04.A.2

El mismo visor Tree permite reorganizar sus once columnas:

- Arrastra una cabecera para colocarla antes o después de otra.
- Arrastra su borde derecho para ajustar la anchura.
- Un clic en la cabecera abre los filtros, el orden y las acciones de columna.
- El botón **Columnas ⚙** permite mostrar, ocultar, mover con flechas,
  fijar y restablecer la distribución. Nombre no se puede ocultar.
- Las columnas fijadas forman un bloque a la izquierda; para mover una
  fuera de él, desfíjala primero. Si la ventana es demasiado estrecha,
  el anclaje se suspende temporalmente.
- Los filtros y la selección IA no cambian al reorganizar la tabla.
  Si ocultas una columna filtrada, se indica que conserva un filtro activo.
- Las preferencias se guardan en localStorage cuando está permitido,
  separadas para exploración y revisión. En páginas locales file://
  la persistencia puede depender del navegador y del nombre del HTML.
  **Guardar distribución JSON / Cargar distribución JSON** permite reutilizar
  la configuración entre distintos HTML. Ese JSON solo contiene claves,
  anchuras y preferencias de columnas; no contiene datos de inventario.

En revisión IA, el orden inicial es Nombre, Decisión, Origen, IA, Tamaño
y las demás columnas. En exploración normal se conserva el orden anterior.
Restablecer columnas no borra selecciones, filtros ni decisiones.

### Comprobaciones manuales de personalización

- [ ] Arrastrar Decisión, IA y Tamaño a distintas posiciones y comprobar sus datos.
- [ ] Redimensionar después de mover, sin cambiar el orden.
- [ ] Filtrar una columna, ocultarla y comprobar el aviso y los resultados.
- [ ] Fijar columnas, desplazarse horizontalmente y comprobar su alineación.
- [ ] Verificar el comportamiento en una ventana estrecha.
- [ ] Seleccionar fichas, reorganizar columnas y comprobar que la selección permanece.
- [ ] Cerrar y abrir el mismo HTML; comprobar persistencia si el navegador la permite.
- [ ] Exportar/importar el JSON de distribución en otro HTML.
- [ ] Restablecer columnas sin perder filtros ni selección.

### Tamaño relativo (%)

Las barras de tamaño ya no colorean el fondo de las filas. La nueva columna
**Tamaño relativo (%)** muestra una barra y un porcentaje calculados respecto
al tamaño lógico total inventariado. Se puede mover, ocultar, fijar,
redimensionar, ordenar y filtrar por intervalo de porcentaje. No representa
espacio físico ocupado ni recuperable. Los tamaños de padres e hijos se
solapan: no se deben sumar sus porcentajes. En un inventario vacío o una
entrada con error se muestra —. Los filtros de tabla no cambian el denominador.

Las distribuciones anteriores mantienen su orden relativo, anchuras,
visibilidad y anclaje; se inserta la nueva columna junto a Tamaño lógico
(si estaba presente, y respetando el bloque de columnas fijadas).

Comprobación manual: verificar que ninguna barra invade otras columnas,
que la raíz muestra 100 % en una captura no vacía, que una entrada vacía
muestra 0 %, que los filtros no alteran los porcentajes y que la nueva
columna se puede mover y ocultar sin alterar la selección IA.

## FASE 04.A.3 · Revisión compacta

El visor de revisión abre con cinco columnas esenciales: Nombre, Decisión,
IA, Tamaño lógico y Tamaño relativo. Las demás siguen disponibles en
**Columnas**. Las distribuciones personalizadas anteriores se respetan;
**Restablecer vista inicial** recupera el diseño compacto. La exploración
normal conserva sus columnas iniciales.

**Opciones** reúne las acciones secundarias, estadísticas exactas,
familias con aviso de actividad, unidades, fechas y recuperación de
selecciones. Las acciones de exportación aparecen cuando hay selección.
El contador de fichas IA principales cuenta solo fichas elegibles sin
solapamiento jerárquico; las alternativas pueden verse expandiendo la rama.

La presentación distingue **Revisar**, **Autónomo**, **Protegido**,
**Contiene pendientes** (contexto), **Incluido** (cubierto por una ficha
superior, no aprobado) y **Vacía** (directorio sin entradas según captura
sin errores). Se cuentan unidades de revisión, no contextos ni hijos
incluidos. El botón Autónomo comprende también protegidos y vacíos.
Los detalles explican los recuentos; no equivalen a permisos de borrado,
ni a una estimación exacta de decisiones humanas futuras.

Las ramas cubiertas por una ficha elegible se pliegan inicialmente en
Revisar. Se pueden expandir y los filtros permiten explorar su interior.
Las excepciones protegidas, errores y conflictos no se ocultan por
herencia de una ficha. No cambia la elegibilidad ni el contrato de
exportación, ni se contacta con IA.

Validación manual: abrir una revisión nueva; comprobar cabecera compacta,
conteos sin duplicados, expansión de una ficha y sus hijos incluidos,
excepciones y errores visibles, filtros de estados, recuperación desde
Opciones, aparición de acciones al seleccionar, restablecer columnas y
ausencia de cambios en las fichas exportadas.

### FASE 04.A.4 · Separación visual TREE / IA

La misma tabla conserva exactamente las once columnas existentes. TREE
agrupa las diez columnas locales a la izquierda; IA agrupa la columna
de selección existente a la derecha. Las cabeceras de grupo comparten
las mismas pistas y anchuras que las columnas, con un separador discreto
y sin sombrear los nombres ni las filas.

Se mantienen filtros, ordenación, sangría, tamaños, visibilidad,
selecciones y preferencias. Las columnas TREE se pueden reorganizar
dentro de su bloque. IA permanece al final; si se inmoviliza, queda
a la derecha. Una distribución anterior se normaliza al nuevo orden
sin perder la anchura, visibilidad, preferencias de anclaje ni orden
relativo de las columnas TREE. Ocultar IA oculta también su cabecera
de grupo. La vista compacta conserva sus cinco columnas iniciales.

No cambia la clasificación, el inventario, las fichas elegibles, el
contrato de exportación ni el estado de envío. No se añaden campos.

Validación visual: comprobar alineación de las dos cabeceras al
desplazarse, mover y redimensionar columnas TREE, impedir movimientos
entre bloques, fijar IA a la derecha, ocultar/restaurar IA, cargar una
distribución anterior y comprobar que la selección se mantiene.
