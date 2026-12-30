# Manual de Consola AD

Consola AD sirve para consultar Active Directory y administrar la parte del dominio que tienes delegada. Usa tu
sesión de Windows: no pide contraseña ni guarda la tuya. Todo lo que está fuera de tu ámbito se puede
consultar pero no modificar, y verás un candado 🔒 junto a esos objetos.

Este manual también está dentro de la aplicación: pulsa **F1** o pulsa **Ayuda** al pie de la barra lateral.

## Novedades por fecha

Cada versión nueva actualiza este manual. La versión instalada se ve abajo a la derecha, en la barra de estado. Numeración: cada 10
versiones menores sube la mayor (1.0, 1.1 … 1.9 y después 2.0).

| Fecha | Versión | Novedades |
|---|---|---|
| 30/12/2026 | 2.0.0 | **Pantalla de arranque** de 2 segundos con el autor y la versión: si el dominio tarda, la consola se abre igual y sigue conectando. **PDF institucional con membrete oficial**: escudo, organismo y centro, fondo blanco y tablas en gris, también en la **Hoja de entrega**. El de portada azul sigue disponible en Ajustes. **Los PDF se abren solos** al generarlos (se puede quitar). **Tamaño de letra** con **Ctrl +**, **Ctrl −** y **Ctrl 0**. |
| 30/12/2026 | 1.9.0 | **Menos botones y más sitio para los datos.** **Barra lateral** corta: 12 entradas en vez de 20, con el número de cuentas bloqueadas y de equipos sin LAPS, el **árbol de OUs** siempre a la vista y Registro, Ajustes y Ayuda al pie. **Listas** con una sola fila de botones: **Consultas** (todas por temas, con buscador), **Guardados**, **Vista** y **Exportar**. **Fechas** como «hace 3 días» (la exacta, al pasar el ratón) y color solo para lo que es un problema. **Ficha**: una fila de pestañas, flechas para pasar al anterior y al siguiente, y **editar o copiar cada campo** en el sitio. **Salud** es una lista que se despliega. **LAPS, BitLocker y Bloqueos** resumen en una línea; en LAPS cada cifra filtra la tabla. Arreglado: la pestaña **Atributos** ya no vuelve sola a Resumen. |
| 23/12/2026 | 1.8.2 | **Repaso de la interfaz**: la barra de selección ya no tapa las ventanas, la ficha ni los avisos; todas las **pestañas de la ficha** se ven sin desplazar; el botón **Aplicar** de **Columnas** vuelve a verse; mejor contraste en modo oscuro y en el tema institucional (también las filas marcadas); en ventanas pequeñas nada se sale de la pantalla. **Teclado**: las cabeceras se ordenan con **Intro**, el tabulador no sale de la ventana abierta y el foco no se pierde al cambiar de sección o pestaña. |
| 23/12/2026 | 1.8.1 | **Acerca de** enseña el autor de la herramienta. |
| 22/12/2026 | 1.8.0 | **Aspecto profesional**: barra lateral fija con los nombres, buscador en la barra de título, **barra de estado** abajo (controlador, dónde puedes escribir, tu cuenta y la versión) y tablas con más filas a la vista. **Inicio** pasa a ser una lista, **Requiere atención**, con lo pendiente primero. La ficha se acopla a la derecha con las tres acciones más usadas y el resto en **Más**. En las listas, **Exportar** reúne Excel, CSV y PDF. |
| 22/12/2026 | 1.7.1 | Los nombres del centro y del organismo ya no vienen escritos en el programa: se ponen en **Ajustes › Apariencia y avisos** (con el tema o el PDF institucional) y salen en los PDF y en la hoja de entrega. |
| 22/12/2026 | 1.7.0 | **Aviso de versiones nuevas**: al abrir la consola y cada 6 horas mira las versiones publicadas en GitHub y, si hay una más nueva, lo marca en la cabecera con sus novedades y el enlace. No descarga ni instala nada. Funciona sin configurar nada. **Acerca de**: pantalla nueva con la versión, **Buscar actualización** y los datos de la instalación. |
| 22/12/2026 | 1.6.1 | Arreglado **Nuevo usuario**: el botón saltaba directamente a «Persona» sin dejar elegir plantilla; ahora empieza en el paso **Plantilla**. Además, «Guardar como plantilla» ya no deja el asistente bloqueado tras crear la cuenta. |
| 22/12/2026 | 1.6.0 | **Bloqueos y fallos**: últimos inicios erróneos de tus usuarios sumando todos los controladores, y **desde qué ordenador se bloquea cada cuenta** (también en Inicio, en la ficha, en la lista de bloqueados y en los avisos). **Filtros guardados**: «Mis consultas» y «Vistas guardadas» se unen en una sola página, con aviso de cambios sin guardar, renombrar, duplicar y fijar en la barra. |
| 21/12/2026 | 1.5.5 | Quitada la **Papelera** (restaurar borrados): sin permiso sobre Deleted Objects no se podía usar. |
| 21/12/2026 | 1.5.4 | **La selección se mantiene al cambiar de filtro**: marca equipos o usuarios con un filtro, cambia a otro y sigue marcando; se suman. La barra flotante dice cuántos no se ven, **Ver** muestra la lista completa (quitar uno a uno o vaciar) y las acciones se aplican a todos. |
| 21/12/2026 | 1.5.2 | **Inicio carga mucho más rápido**: cada indicador se calcula aparte, todos a la vez, y aparece en cuanto está listo. Al abrir se ven los valores de la última vez (en gris, «Actualizando…») hasta que llegan los nuevos. Las búsquedas en varias OUs del ámbito van en paralelo. |
| 21/12/2026 | 1.5.1 | **Papelera**: si tu cuenta no puede ver lo borrado ya no sale «Puedes ver lo borrado» con la lista vacía; dice cuántos borrados hay que no ves y cómo pedir el permiso (manual). Selector **Mi ámbito / Todo el dominio**. |
| 21/12/2026 | 1.5.0 | **Papelera**: usuarios y equipos borrados de tu ámbito que siguen en la papelera de reciclaje de AD, con fecha de borrado y de purga; **restaurar** a su OU o a otra, uno o varios a la vez, con su contraseña y sus grupos. El aviso de borrar trae **Ver en la Papelera**. |
| 20/12/2026 | 1.4.0 | Tarjetas de Inicio **Cambios en AD · últimas 24 h** y **Contraseñas que caducan en 14 días**; botón **¿Desde dónde se bloquea?** (equipo de origen del bloqueo); pestaña **Acceso efectivo** (grupos anidados); **Hoja de entrega** de la cuenta en PDF para imprimir y firmar. |
| 20/12/2026 | 1.3.0 | **PDF institucional** (portada azul, cabecera del centro, apartados) e **informe de salud en PDF**; **copia local** (las listas se abren al momento); **informes programados** a una carpeta; **deshacer desde el Registro**; pestaña **Historia** en la ficha; **avisos de Windows**; **editar campos** de varios usuarios a la vez. |
| 17/12/2026 | 1.2.0 | Barra flotante al seleccionar, tarjeta al pasar el ratón, **Agrupar por** en las listas, ficha con franja de color y aro de estado, **acciones en Ctrl+K**. |
| 17/12/2026 | 1.1.0 | **Vista dividida**: se abre con tus usuarios a un lado y tus grupos al otro; suelta usuarios encima de cualquier grupo para añadirlos. Casilla **Con subOUs**. |
| 17/12/2026 | 1.0.0 | Primera versión mayor: reúne todo lo anterior. Desde aquí, cada 10 versiones menores sube la mayor. |
| 17/12/2026 | 0.12.1 | Esta tabla de novedades en el manual. |
| 17/12/2026 | 0.12.0 | **Plantilla desde un usuario** y **Nuevo usuario como este** (clic derecho o ficha): copia OU, departamento, cargo, oficina y grupos. |
| 17/12/2026 | 0.11.0 | **Borrar usuarios y equipos** (clic derecho, ficha o selección), escribiendo BORRAR para confirmar. Respeta tus permisos delegados. |
| 17/12/2026 | 0.10.0 | Aspecto moderno (2): búsqueda centrada, paneles de cristal, tabla sin rejilla con acciones al pasar el ratón, Inicio en bloques, barra lateral flotante. |
| 17/12/2026 | 0.9.0 | Aspecto moderno: ventana sin marco con Mica, tarjetas redondeadas, avatares, minigráficos en Inicio, color de acento y modo como Windows. |
| 16/12/2026 | 0.8.0 | Tema institucional del CIS, vista dividida y exportaciones directas a Descargas con «Abrir» y «Abrir carpeta». |
| 16/12/2026 | 0.7.1 | Tour guiado la primera vez. |
| 16/12/2026 | 0.7.0 | Consultas de equipos (sin soporte, sin BitLocker, LAPS caducado, duplicados), limpieza de obsoletos en dos pasos, restablecer cuenta de equipo, historial de sesiones. |
| 16/12/2026 | 0.6.0 | Filtros por columna, chips que filtran, vistas guardadas, asistente de alta con plantillas, progreso y cancelar. |
| 16/12/2026 | 0.5.1 | Consultas rápidas agrupadas por temas. |
| 16/12/2026 | 0.5.0 | Pantalla de arranque, añadir y quitar de grupos desde la ficha y el clic derecho, este manual (F1). |
| 16/12/2026 | 0.4.1 – 0.4.2 | Más consultas rápidas de usuarios: con y sin correo, contraseñas, caducidad, datos incompletos, privilegiados. |
| 16/12/2026 | 0.4.0 | Columnas ajustables, pestañas, edición en la tabla, arrastrar a OU o grupo, favoritos, densidad, comparar, campana de avisos. |
| 16/12/2026 | 0.3.0 | Inicio, panel lateral, clic derecho, árbol de OUs, selección múltiple y deshacer. |
| 16/12/2026 | 0.2.3 – 0.2.6 | LAPS, BitLocker, administración, sesiones, altas de usuarios y equipos, salud del ámbito, acciones masivas desde CSV. |
| 16/12/2026 | 0.1.1 – 0.1.5 | Cambiar de OU desde la barra lateral, ámbito con varias OUs, versión visible. |
| 16/12/2026 | 0.1.0 | Primera versión: consultas, filtros, exportar a CSV, Excel y PDF, lastLogon real, registro. |

## Primeros pasos

1. Abre Consola AD en un equipo unido al dominio, con tu cuenta del dominio.
2. La primera vez aparece el asistente. Elige en el árbol **la OU que administras**. El asistente comprueba qué
   puedes hacer en ella (crear, desbloquear, restablecer contraseñas, habilitar o deshabilitar).
3. Si tus usuarios y tus equipos están en OUs distintas, añade la otra en **Ajustes › Tu ámbito › Añadir OU**.
   «Mi ámbito» buscará en todas.

Al arrancar verás durante 2 segundos una pantalla con la versión y el autor, y después se abre **Inicio**. Si el
dominio tarda en responder, la conexión sigue por detrás: la barra de estado pone «Conectando…».

## Tour guiado

La primera vez que entras, un tour de seis pasos señala las partes clave: tu ámbito, las secciones, el
buscador, las consultas y la vista, la lista y la ayuda. Avanza con **Siguiente** (o →), vuelve con **Atrás** (o ←)
y ciérralo con **Esc**. Para verlo otra vez: botón **Ver el tour guiado** en este manual o en la lista de atajos (**?**).

## La pantalla

- **Barra de título** (arriba del todo): el buscador (**Ctrl+K**), la campana de avisos 🔔, los atajos de teclado, el
  modo claro u oscuro y los botones de la ventana. Arrástrala para mover la ventana y haz doble clic para
  maximizarla. En Windows 11 deja ver el escritorio difuminado (Mica).
- **Barra lateral** (izquierda), siempre a la vista: el recuadro «Administras» (pulsa para cambiar de OU), las
  secciones, los filtros que hayas fijado y el **árbol de OUs**. Al pie están **Registro**, **Ajustes** y **Ayuda**.
  - El número rojo de **Bloqueos y fallos** son las cuentas bloqueadas ahora; el gris de **LAPS y BitLocker**, los
    equipos sin LAPS.
  - Algunas entradas reúnen varias páginas, con pestañas bajo el título: **LAPS y BitLocker**, **Sesiones** (abiertas
    ahora e historial), **Tareas** (acciones desde CSV, limpieza de equipos e informes programados) y **Ayuda** (manual y
    acerca de). Con **Ctrl+K** vas directamente a cualquiera.
- **ⓘ** junto al título: enseña la explicación de la página.
- **Pestañas** (sobre la lista): puedes tener varias vistas abiertas a la vez. **Ctrl+T** abre una nueva con la vista
  actual, **Ctrl+W** cierra la pestaña y **Ctrl+Tab** pasa a la siguiente.
- **Barra de estado** (abajo): el controlador al que estás conectado (el punto verde indica que hay conexión), la OU
  donde puedes escribir, tu cuenta y la versión instalada.
- **Panel lateral** (derecha): al pulsar una fila se abre ahí su ficha, sin salir de la lista. **Esc** lo
  cierra y el botón ⤢ la abre a pantalla completa.

## Inicio

Resumen de tu ámbito: cuentas bloqueadas, contraseñas caducadas o a punto de caducar, usuarios y equipos
inactivos y equipos sin LAPS. Pulsa un indicador para ver la lista.

**Requiere atención** pone primero lo que tiene algo pendiente y al final lo que está a cero. Cada línea dice cuántos
hay ahora, cuántos había hace 7 días y una barra por cada uno de los últimos 14 días (la azul es hoy). Los recuentos
se guardan en este equipo cada vez que abres Inicio, así que las barras se van completando con los días.

**Carga rápida.** Inicio no analiza todo el ámbito de golpe: cada indicador hace su propia búsqueda pequeña
(el controlador solo devuelve las cuentas que cuentan) y todas van a la vez, así que cada línea aparece en
cuanto su dato está listo. Mientras tanto ves los valores de la última vez en gris con «Actualizando…»; arriba
pone de qué hora son. Si una línea no se puede calcular, lo dice al pasar el ratón y el resto sigue. Al
pulsar un indicador se abre **Salud del ámbito**, que sí hace el análisis completo.

- **Bloqueadas ahora** tiene un botón **Desbloquear** por cuenta y otro para desbloquearlas todas.
- **Actividad reciente** muestra lo último del registro.
- **Favoritos** y **Abiertos recientemente** dan acceso rápido a las fichas que usas a menudo.
- **Cambios en AD en las últimas 24 horas**: qué objetos de tu ámbito han cambiado en el último día y qué atributos
  (bloqueo, contraseña, departamento, miembros de un grupo, LAPS…), en qué controlador se originó el cambio y si
  se hizo desde esta consola (con tu cuenta) o desde fuera (otra herramienta, el propio equipo o el sistema).
  Pulsa una línea para abrir la ficha.
- **Contraseñas que caducan en 14 días**: usuarios habilitados cuya contraseña caduca pronto o caducó hace
  menos de 30 días, con una barra por día. **Copiar lista para avisar** copia nombre, correo y fecha para pegarlo
  en un correo.

## Buscar

- **Ctrl+K** abre el buscador global, que busca en todo el dominio por nombre, cuenta, correo o equipo. Sin
  escribir nada te muestra tus favoritos y lo último que has abierto.
- **Acciones desde Ctrl+K**: escribe lo que quieres hacer, como «nuevo usuario», «dividida», «salud», «ajustes»
  u «oscuro», y pulsa Intro. Empieza por **>** para ver solo acciones.
- En cualquier lista, **/** o **Ctrl+F** lleva al cuadro «Filtrar en los resultados».

## Listas de usuarios, equipos y grupos

Arriba, junto al título, se elige **dónde se busca** y está el botón de crear. Debajo hay una sola fila: el cuadro de
filtrar, **Consultas**, **Guardados**, **Vista** y **Exportar**.

- **Dónde se busca**: *Mi ámbito*, *Todo el dominio* (solo lectura fuera de tu OU) u *Otra OU*. Con «Otra OU» puedes
  marcar **Incluir subOU**.
- **Consultas**: abre todas las consultas preparadas, por temas (en usuarios: *Estado de la cuenta*, *Contraseña*,
  *Actividad*, *Datos* y *Grupos y privilegios*) y con un buscador. El botón se resalta y enseña el nombre de la que
  está puesta.
- **Condiciones propias**: desde el mismo panel de **Consultas** añades las tuyas: campo, operador y valor. Las
  condiciones activas salen bajo los botones; la ✕ quita una y **Quitar todo**, todas. Con dos o más eliges si se cumplen
  *todas* o *alguna*. En «Avanzado» puedes escribir además un filtro LDAP.
- **Vista**: **Elegir columnas**, **Filtrar por columna** (una fila de cuadros bajo las cabeceras), **Calcular el último
  inicio real**, **Abrir la vista dividida** y **Agrupar por**.
- **Estado**: solo lleva color lo que pide atención (rojo bloqueada, ámbar aviso). Pulsa un estado (*Bloqueada*,
  *Deshabilitada*, *No caduca*…) para ver solo las filas que lo tienen. El aviso trae **Quitar** para deshacerlo.
- **Fechas**: salen como «hoy», «ayer» o «hace 3 días». Deja el ratón encima para ver la fecha y la hora exactas; al
  exportar sale siempre la fecha completa.
- **Guardar filtro**: aparece cuando hay algo que guardar (consulta, ámbito, columnas, orden y filtros de la tabla). Ver
  el apartado **Filtros guardados**.
- **Lista vacía**: si no sale nada, la consola explica el motivo (el ámbito, la consulta o los filtros de la
  tabla) y ofrece botones para quitar los filtros, buscar en todo el dominio o añadir una OU a tu ámbito.
- **Columnas**: en **Vista › Elegir columnas** decides cuáles ver. Arrastra el **borde** de una cabecera para cambiar el ancho (doble
  clic: ancho automático) y la **cabecera** entera para cambiar el orden. Pulsa la cabecera para ordenar
  (con teclado: **Tab** hasta la cabecera e **Intro**; otra vez, orden inverso).
- **Último inicio real** (en **Vista**): pregunta a todos los controladores, porque el dato replicado puede llevar hasta
  14 días de retraso. Una ventana muestra cuántos controladores han respondido y permite **Cancelar**.
- **Acciones de la fila**: al pasar el ratón por una fila aparecen a la derecha **Ver en el panel** y **⋯**
  (el mismo menú que el clic derecho).
- **Exportar**: abre un menú con Excel, CSV y PDF de lo que ves, filtro incluido. El archivo se guarda directamente en tu
  carpeta **Descargas** sin preguntar (si el nombre ya existe se añade «(2)», «(3)»…). Sale un aviso con
  **Abrir** (lo abre con Excel o el visor de PDF) y **Abrir carpeta** (abre Descargas con el archivo
  marcado). En **Ajustes › Exportación** puedes hacer que pregunte dónde guardar. Los
  PDF se abren solos al generarlos; ahí mismo puedes quitarlo o hacer que también se abran los Excel y CSV.

### Filtros guardados

- **Guardar**: deja la lista como la quieres y pulsa **Guardar filtro**. La ventana enseña qué se guarda y deja elegir
  si se fija en la barra lateral.
- **Abrir**: con el botón **Guardados** de cada lista, desde la barra lateral (los fijados) o en la página
  **Filtros guardados**, a la que se llega desde ese mismo botón.
- **Cambiar**: si tocas algo con un filtro abierto aparece **Modificado**. **Guardar cambios** lo actualiza (se puede
  deshacer) y **Descartar** lo deja como estaba. Las columnas que cambies son solo de ese filtro.
- **Administrar**: la página **Filtros guardados** enseña cada uno en una tarjeta con sus condiciones. Tiene buscador;
  la estrella fija o quita de la barra lateral y **⋯** cambia el nombre, duplica o borra.
- Lo que tenías en «Mis consultas» y en «Vistas guardadas» está ahora aquí, y los informes programados que lo usaban
  siguen igual.

### Seleccionar varias filas

- **Ctrl+clic** añade o quita una fila. **Mayús+clic** selecciona un rango. Las casillas de la izquierda
  hacen lo mismo y la de la cabecera marca todas.
- Con teclado: **Espacio** marca la fila, **Mayús+↑/↓** amplía la selección y **Ctrl+A** marca todas.
- Antes de actuar sobre varios objetos (deshabilitar, mover, añadir o quitar de un grupo…) verás **cuántos son y
  la lista con sus nombres**. Mientras se aplica, una barra muestra el progreso y **Cancelar** detiene lo que
  falta. Lo ya hecho se puede deshacer desde el aviso.
- Con varias filas marcadas aparece abajo una **barra flotante** con botones directos: **Desbloquear**,
  **Deshabilitar**, **Mover**, **A un grupo** y **Borrar**. **Más** (o el clic derecho) tiene el resto: habilitar,
  quitar de un grupo, comparar dos, copiar y exportar la selección. La ✕ o **Esc** quitan la selección (si había
  elementos ocultos por el filtro, el aviso trae **Deshacer**). Con la ficha abierta o en una ventana pequeña los
  botones se quedan en iconos: deja el ratón encima para ver qué hace cada uno. Lo mismo pasa con **Vista** y
  **Exportar** cuando la ficha está abierta en una ventana que no es muy ancha.
- **La selección se mantiene al cambiar de filtro.** Puedes filtrar (texto, filtros por columna, chips de estado o
  otra consulta), marcar unos equipos, cambiar el filtro y marcar otros: se van sumando. La barra flotante
  dice cuántos hay en total y cuántos **no se ven** con el filtro actual, y la línea de resultados también
  («3 seleccionados (2 no visibles)»). Las acciones de la barra (deshabilitar, mover, a un grupo, borrar,
  exportar la selección…) se aplican a **todos** los seleccionados, se vean o no; la confirmación los lista.
- **Ver** en la barra abre la lista completa de la selección: los ocultos llevan «oculto por el filtro», la ✕ de
  cada uno lo quita y **Vaciar selección** la deja a cero.
- Un clic normal en una fila abre su vista rápida; si hay seleccionados ocultos por el filtro no se pierden. La
  casilla de la cabecera marca o desmarca solo las filas que se ven.
- **Agrupar por** (en **Vista**): agrupa las filas por cualquier columna (departamento, estado,
  OU…). Pulsa la cabecera de un grupo para plegarlo o desplegarlo; **Seleccionar grupo** marca todas sus filas.
- **Tarjeta al pasar el ratón**: deja el ratón un momento sobre una fila y verás un resumen (cuenta, último
  inicio, grupos y OU) sin abrir la ficha.

### Editar campos de varios usuarios a la vez

Selecciona varios usuarios y pulsa **Editar campos** en la barra flotante (o en el clic derecho). Marca los campos
que quieres cambiar (departamento, cargo, oficina, empresa, descripción), escribe el valor nuevo y revisa la vista
previa **Antes / Después**. Al aplicar se ve el progreso; el aviso final trae **Deshacer** y cada cambio queda en el
Registro, desde donde también se puede deshacer uno a uno.

### Editar en la tabla

Haz **doble clic** (o pulsa **F2**) en una celda de correo, departamento, cargo, empresa, oficina, teléfono,
móvil, nº de empleado, descripción o ubicación. **Intro** guarda y **Esc** cancela. Solo funciona con objetos
de tu ámbito y con permiso sobre ese campo.

## Menú del clic derecho

Sobre cualquier fila (o con la tecla **Menú** o **Mayús+F10**):

- **Ver en el panel**, **Abrir ficha completa**, **Abrir en pestaña nueva** (también con clic central).
- Usuarios: **Desbloquear**, **Restablecer contraseña…**, **Nuevo usuario como este…** y **Crear plantilla desde este usuario…**
- Equipos: **Ver contraseña LAPS**, **Ver claves BitLocker** y **Sesiones abiertas**.
- **Habilitar / Deshabilitar** y **Editar campos…**
- **Mover a otra OU…**, **Añadir a un grupo…** y **Quitar de un grupo…**
- **Comparar con…**, **Añadir a favoritos**, **Copiar nombre** y **Copiar DN**.
- Usuarios y equipos: **Borrar…** (en rojo, al final del menú).

Las opciones que tus permisos no permiten salen en gris. Pasa el ratón por encima para ver el motivo.

## La ficha de un objeto

Arriba están el nombre, la OU y el estado (verde activa, ámbar aviso, rojo bloqueada o con problema).

Con la ficha en el panel, las flechas **↑ ↓** de arriba pasan al objeto anterior o siguiente de la lista sin cerrarla.

**Pestañas**:

- Usuarios: **Resumen**, **Grupos**, **Acceso**, **Actividad** y **Atributos**.
- Equipos: **Resumen**, **LAPS**, **BitLocker**, **Grupos**, **Actividad** y **Atributos**.
- Grupos: **Resumen**, **Miembros**, **Miembro de** y **Atributos**.

**Actividad** reúne los **cambios**, las **sesiones** (en un usuario, los equipos con sesión) y el **último inicio
real**. **Atributos** enseña todos, con buscador.

Los **cambios** son una línea de tiempo, de lo más reciente a lo más antiguo: fechas de Active Directory
(creación, última modificación, contraseña cambiada, último inicio, bloqueo, último intento fallido) junto con
los hechos desde esta consola (grupos, campos, movimientos, habilitar o deshabilitar, deshacer).

**Editar y copiar un campo**: pasa el ratón por un campo del resumen. El lápiz lo edita ahí mismo (**Intro** guarda,
**Esc** cancela y el aviso trae **Deshacer**) y el otro botón copia el valor. El lápiz solo sale en los campos que puedes
cambiar.

Bajo el nombre están las tres acciones más usadas (en un usuario, **Contraseña…**, **Inicios erróneos** y
**Entrega**; si está bloqueado, **Desbloquear** va la primera). El resto está en **Más**: **Editar campos…**, **Mover a
otra OU…**, habilitar o deshabilitar, añadir a un grupo, crear otro usuario como este, borrar… Debajo va el
**resumen**: último inicio de sesión, contraseña (cuándo caduca o si no caduca), caducidad de la cuenta y número de
grupos (en equipos: sistema y contraseña de equipo; en grupos: tipo, miembros y responsable). La estrella ☆ junto al
nombre lo añade a favoritos.

La pestaña **Acceso** (acceso efectivo) muestra todos los grupos del usuario: los directos y los heredados por
anidamiento, en árbol, con la descripción de cada grupo (que suele decir a qué carpeta o aplicación da acceso).
El buscador resalta un grupo o recurso («nóminas», «VPN»…). Si un grupo se contiene a sí mismo se marca como
**anidamiento circular**.

### ¿Desde dónde se bloquea?

La ficha de un usuario bloqueado dice arriba **Bloqueada desde** y el equipo; pulsa su nombre para abrir su ficha. El
botón **¿Desde dónde se bloquea?** (o **Inicios erróneos**, si no está bloqueado) enseña los últimos 7 días:

- Los **bloqueos** (evento 4740 del controlador principal, PDC) con su equipo de origen.
- Los **inicios erróneos uno a uno**: cuándo, desde qué equipo, tipo (Kerberos, NTLM, tarea programada, servicio…) y
  motivo. Se leen en el PDC y en los controladores con fallos recientes, seis como mucho.
- El **contador de cada controlador**.
- **Buscar en sus equipos**: mira en el registro de los equipos donde el historial de sesiones ha visto a ese usuario
  (hasta 10). Hace falta ser administrador en ellos.

Para ver el equipo de origen, tu cuenta debe poder leer el registro de seguridad de los controladores: pide que la
añadan al grupo **Lectores del registro de eventos** (Event Log Readers) del dominio. Si no puede, la consola lo dice y
el resto funciona igual. El origen también puede ser un móvil o un servidor de correo que no esté en el dominio.

### Hoja de entrega

**Hoja de entrega** (botón **Entrega** en la ficha de un usuario, y también en la ventana de la contraseña generada al crear un usuario o
restablecerla) prepara una hoja para firmar (con el membrete oficial si el estilo de PDF es el institucional): usuario, correo, departamento, cargo, contraseña
provisional, los pasos del primer inicio de sesión y las firmas de quien entrega y quien recibe. **Guardar PDF**
la guarda en Descargas para imprimirla. Desde la ficha sale sin contraseña, con un recuadro para escribirla a
mano. La contraseña nunca se guarda en el registro.

## Cómo añadir un usuario a un grupo

Hay cuatro formas. Elige la que te resulte más cómoda:

1. **Desde la ficha del usuario**: abre el usuario, pulsa **Añadir a un grupo…** (en **Más** o en
   la pestaña **Grupos**), escribe parte del nombre del grupo, elígelo con las flechas o con el ratón y
   pulsa **Intro**.
2. **Con el clic derecho**: clic derecho sobre el usuario › **Añadir a un grupo…** › busca el grupo › Intro.
3. **Varios usuarios a la vez**: selecciónalos con Ctrl+clic o Mayús+clic › **Acciones** › **Añadir a un
   grupo…**
4. **Arrastrando**: abre la ficha del grupo en el panel lateral y arrastra hasta ella las filas de usuarios.

Para **quitarlo**: en la pestaña **Grupos** del usuario, botón **Quitar** junto al grupo, o clic derecho ›
**Quitar de un grupo…** Desde el grupo: pestaña **Miembros** › **Quitar**, o **Añadir miembros…** para el
caso contrario.

Hace falta permiso para modificar el grupo. Normalmente son los grupos de tu ámbito. Cada cambio queda en el
**Registro** y se puede deshacer desde el aviso.

## Dar de alta un usuario

**Usuarios › Nuevo usuario** abre un asistente en cinco pasos:

1. **Plantilla**: elige una (por ejemplo, una por departamento) o «Sin plantilla». La plantilla rellena la OU,
   el departamento, el cargo, la descripción, la empresa, la oficina, el teléfono y los grupos.
2. **Persona**: nombre, apellidos y correo. La cuenta se propone sola (inicial y primer apellido).
3. **Organización**: OU donde se crea y datos del puesto.
4. **Grupos**: los grupos a los que se añade nada más crearla.
5. **Contraseña y resumen**: generar o escribir la contraseña, si debe cambiarla y si queda habilitada. Revisa
   el resumen y pulsa **Crear usuario**. Marca **Guardar como plantilla** para reutilizar lo elegido.

Las plantillas se guardan en este equipo. La ✕ de una plantilla la borra.

**A partir de un usuario que ya existe** (clic derecho sobre él o botones de su ficha):

- **Crear plantilla desde este usuario…**: guarda como plantilla su OU, departamento, cargo, descripción, empresa,
  oficina y grupos directos. Propone como nombre el departamento. Si ya hay una plantilla con ese nombre, la sustituye.
- **Nuevo usuario como este…**: abre el asistente ya relleno con esos mismos datos, directamente en el paso
  **Persona**, sin guardar plantilla.

En los dos casos no se copia nada personal: nombre, cuenta, correo, teléfono ni contraseña.

## Mover objetos de OU

Arrastra las filas (o la selección) hasta una OU del **árbol** de la barra lateral, o usa clic derecho ›
**Mover a otra OU…**. La consola pide confirmación. El origen y el destino tienen que estar en tu ámbito.

## Borrar usuarios y equipos

Tres sitios: clic derecho › **Borrar…**, **Más › Borrar…** en la ficha, o con varias filas marcadas
› **Acciones** › **Borrar… (n)**. Para confirmar hay que escribir **BORRAR**.

- Solo dentro de tu ámbito, y solo si tu delegación en esa OU incluye «Eliminar» (o «Eliminar subárbol» para
  equipos con objetos dentro, como claves BitLocker). Si no, AD lo rechaza y la consola te dice el motivo.
- No se puede borrar tu propia cuenta ni objetos críticos del sistema.
- No se deshace desde la consola. Si dudas, deshabilita o usa la limpieza en dos pasos.
- Al borrar un equipo se pierden sus claves BitLocker y LAPS guardadas en AD; para volver a usarlo hay que unirlo
  de nuevo al dominio. Cada borrado queda en el registro de auditoría.

## Vista dividida

**Vista dividida** (en una lista, **Vista › Abrir la vista dividida**, o con Ctrl+K) pone dos listas una junto a otra. Al abrirla se ven los
**usuarios de tu OU** a la izquierda y los **grupos de tu OU** a la derecha. En cada lado puedes cambiar:

- **OU…**: la unidad organizativa, y el desplegable de tipo (usuarios, equipos o grupos). **Con subOUs** incluye
  también las OUs que cuelgan de ella (por ejemplo, Usuarios y Grupos dentro de tu sede).
- **Grupo…**: un grupo concreto; se ven sus miembros.

Para trabajar:

- Selecciona filas a un lado (Ctrl+clic, Mayús+clic) y **arrástralas** al otro.
- Si el otro lado es una **lista de grupos**, suelta **encima del grupo** que quieras: se resalta y los usuarios o
  equipos se añaden a ese grupo.
- Si el otro lado es un **grupo** (Grupo…), lo que sueltes se añade como miembro.
- Si el otro lado es una **OU** con usuarios o equipos, se mueven a esa OU.
- Antes pide confirmación cuando son varios y después el aviso trae **Deshacer**. Solo se mueven objetos de tu ámbito.
- Doble clic en una fila abre su ficha en el panel lateral.

## Árbol de OUs

- Está siempre en la barra lateral, con un cuadro para filtrarlo. El botón de lista de su cabecera abre todas las OUs en
  una tabla.
- Al pulsar una OU se ve lo que contiene directamente, como en la consola clásica.
- Con el clic derecho puedes ver los usuarios, equipos o grupos de esa OU, **Administrar esta OU**,
  **Añadir a mi ámbito**, añadirla a favoritos o copiar el DN.
- 🔒 indica que solo tienes lectura. «tu OU» marca la que administras.

## Comparar dos objetos

Selecciona dos filas › **Comparar los dos**, o clic derecho › **Comparar con…**. Verás los campos distintos
resaltados y los grupos que tiene cada uno. El botón **Añadir a … a estos N** iguala los grupos que faltan.

## Seguridad y equipos

### Bloqueos y fallos

Usuarios de tu ámbito que han fallado la contraseña en las últimas 24 horas, 7 días o 30 días, y los que están
bloqueados. Se pregunta a **todos los controladores**, porque cada uno solo cuenta sus fallos; si alguno no responde se
indica cuál.

- **Por usuario**: último inicio erróneo, fallos seguidos (vuelve a cero al entrar bien), equipo desde el que se bloqueó
  y **Detalle**.
- **Por equipo de origen**: qué equipos bloquean cuentas, cuántas veces y a quién.
- El equipo de origen sale también en Inicio, en la consulta **Bloqueados** y en los avisos.

- **LAPS** (LAPS y BitLocker › LAPS): contraseña del administrador local de cada equipo (Windows LAPS y LAPS antiguo). Está oculta
  hasta que pulsas el ojo y cada consulta queda registrada. Al copiarla, se borra del portapapeles a los
  30 segundos. La línea de cifras de arriba filtra la tabla: pulsa una para ver solo esos equipos y otra vez para verlos
  todos.
- **BitLocker**: claves de recuperación. Puedes buscar por el ID de la clave que muestra la pantalla azul.
- **Consultas de equipos** (Equipos › **Consultas**): *Sistema sin soporte* (Windows XP, Vista, 7, 8, 10 y
  Server 2003/2008/2012, habilitados), *Sin clave BitLocker en AD*, *LAPS caducado*, *Nunca unidos al dominio*
  (cuentas creadas que nunca han iniciado sesión) y *Nombres duplicados* (mismo nombre o nombre DNS, incluidos los
  conflictos de replicación «CNF»). «Sin clave BitLocker» solo es fiable si tienes permiso para leer las claves.
- **Limpieza de equipos** (en **Tareas**): equipos sin iniciar sesión en más de N días (90 por defecto). Paso 1: **Deshabilitar los
  marcados**. Paso 2, cuando nadie los eche en falta: **Mover los marcados** a la **OU de bajas** (se elige una vez y
  se recuerda). Todo sale marcado: desmarca lo que no quieras tocar. Cada paso confirma con la lista y se puede
  deshacer desde el aviso.
- **Restablecer cuenta de equipo** (ficha del equipo o clic derecho): para cuando falla la relación de confianza
  con el dominio. La contraseña de máquina vuelve a la inicial y después hay que sacar el equipo del dominio y
  volver a unirlo con el mismo nombre. Si aún puedes entrar como administrador local, suele bastar con
  `Test-ComputerSecureChannel -Repair` en el propio equipo.
- **Historial de sesiones**: cada vez que la consola consulta sesiones (**Actividad** en la ficha de un equipo
  o «Sesiones abiertas») guarda en este equipo quién estaba, la primera y la última vez y cuántas veces se le ha
  visto. Se ve en la ficha del equipo, en la del usuario y en **Sesiones › Historial**, con
  botones para borrar lo antiguo o todo. No registra todos los inicios de sesión, solo lo que la consola ha visto.
- **Sesiones abiertas**: quién tiene sesión en cada equipo. Necesita ser administrador en los equipos. Se puede **Cancelar** mientras recorre los equipos.
- **Salud del ámbito**: indicadores de cuentas y equipos que conviene revisar, con su número. Pulsa uno para desplegar
  su lista debajo, con su exportación.
  **Informe PDF** genera el informe completo: resumen con cifras, tabla de indicadores y un apartado por cada
  indicador con objetos afectados (y los sistemas operativos).
- **Acciones desde CSV** (en **Tareas**): desde un CSV o pegando columnas: desbloquear, habilitar o deshabilitar, restablecer
  contraseñas, cambiar campos, añadir o quitar de un grupo, crear usuarios o equipos y forzar el cambio de
  LAPS. Primero se comprueba cada línea sin tocar nada y después se aplica. **Cancelar** termina la línea en curso y no aplica las demás.

Las exportaciones con contraseñas o claves solo salen como Excel cifrado con una contraseña que eliges tú.

## Informes programados

**Informes programados** (barra lateral, **Tareas**) ejecuta solo una consulta, un filtro guardado
o el **informe de salud**, cada día, cada semana o cada mes a la hora que elijas, y guarda el
archivo (PDF institucional, PDF sencillo, Excel o CSV) en una carpeta, también de red (**Elegir…**). El archivo se
llama como el informe más la fecha y la hora. Puedes pedir que no se genere archivo si la consulta sale vacía.

- Se ejecutan **mientras Consola AD está abierta**, aunque esté minimizada. Si a la hora prevista estaba cerrada,
  el informe se genera al abrirla.
- Cada tarjeta muestra la última ejecución (con su error, si lo hubo) y la próxima. **Ejecutar ya** lo genera al
  momento; el interruptor lo pone en pausa.
- Las consultas usan tu ámbito y tus permisos. Las contraseñas LAPS y claves BitLocker no se pueden programar.

## Copia local

Las listas que ya has abierto salen **al momento** desde la copia local de este equipo. Bajo el recuento se ve
*Desde la copia local (hace N min) · comprobando cambios…* mientras se repite la consulta en AD; al terminar la
lista se actualiza sola y pone *Al día · N cambios aplicados*. Si AD no responde, sigues viendo la copia y se
avisa en rojo. La lista abierta se vuelve a comprobar cada pocos minutos y al volver a la ventana.

En **Ajustes › Copia local** se activa o desactiva, se elige cada cuánto comprobar y se puede **Vaciar**. No guarda
contraseñas LAPS ni claves BitLocker.

## Avisos y deshacer

- Cada cambio muestra un aviso abajo a la derecha. Si se puede deshacer (habilitar o deshabilitar, editar,
  mover, grupos, OUs del ámbito, borrar una consulta), trae el botón **Deshacer**. También puedes pulsar
  **Ctrl+Z** mientras el aviso está visible.
- No se pueden deshacer el desbloqueo ni el restablecimiento de contraseña.
- La **campana** 🔔 comprueba cada pocos minutos si hay cuentas bloqueadas nuevas en tu ámbito. Desde
  **Ajustes** puedes cambiar el intervalo o desactivarla.
- **Avisos de Windows**: además, salen en la esquina de Windows (aunque la consola esté minimizada) las cuentas
  bloqueadas nuevas, los equipos con la contraseña LAPS caducada y los informes programados que fallan. Se eligen
  en **Ajustes › Avisos de Windows**, con un botón para enviar un aviso de prueba.
- **Deshacer desde el Registro**: los cambios de campos, habilitar o deshabilitar, mover y añadir o quitar de un
  grupo tienen un botón **Deshacer** en el Registro, aunque haya pasado tiempo. Pide confirmación, hace lo
  contrario y deja la línea tachada como *Deshecho*.

## Versiones nuevas

Al abrir la consola, y después cada 6 horas, se mira cuál es la última versión publicada en GitHub (Releases). Si es
más nueva que la instalada:

- sale un aviso la primera vez y queda la marca **Nueva x.y.z** en la barra de título, y también en la campana 🔔;
- al pulsarla se ven las notas de esa versión, y **Abrir en GitHub** abre su página en el navegador.

La consola **no descarga ni instala nada**. No avisa de borradores ni de versiones preliminares. Si no hay red no
molesta: el resultado de la última comprobación está en **Ajustes › Versiones nuevas**, donde también se desactiva.

### Acerca de

**Acerca de**, en **Ayuda** (o con Ctrl+K), enseña el autor de la herramienta, la versión instalada, el botón **Buscar actualización**,
el enlace a las versiones de GitHub y los datos de esta instalación (dominio, controlador, cuenta y OU), con **Copiar
datos** para pegarlos en un correo.

### Token de lectura (opcional)

El repositorio es público, así que **no hace falta nada**: el aviso funciona sin configurar. Solo si vuelve a ser
privado hay que guardar un token una vez en cada equipo:

1. En GitHub: **Settings › Developer settings › Personal access tokens › Fine-grained tokens › Generate new token**.
2. En **Repository access** elige **Only select repositories** y marca solo `gestion-ad`.
3. En **Permissions** añade **Contents** con acceso **Read-only**, y nada más. Elige cuándo caduca.
4. Copia el token, pégalo en **Ajustes › Versiones nuevas** y pulsa **Guardar token**. Se comprueba antes de guardarlo.

El token se guarda en el Administrador de credenciales de Windows de tu usuario, no en los archivos de la consola, y
solo se envía a GitHub, y únicamente cuando sin él no se pueden ver las versiones. No lo compartas.

## Ajustes

- **Tu ámbito**: cambiar la OU y añadir o quitar OUs adicionales.
- **Apariencia y avisos**: modo claro u oscuro (**Como Windows** cambia a la vez que Windows), color de
  acento, tema (**Estándar** o **Institucional**, con los colores de los informes del
  centro y una banda arriba con el nombre del centro, que escribes tú), densidad compacta, tamaño de letra (de 12 a 17 px, también con **Ctrl +**, **Ctrl −** y **Ctrl 0**), avisos de bloqueos y borrar el historial.
- **Conexión**: controlador concreto y LDAPS (actívalo si el DC rechaza LDAP sin TLS o para cambiar
  contraseñas).
- **Consultas**: días para considerar inactiva una cuenta, máximo de resultados y tamaño de página.
- **Copia local**, **Avisos de Windows** y **Versiones nuevas**: ver sus apartados.
- **Exportación**: dónde se guardan los archivos (Descargas o preguntar), qué se abre solo al terminar (los PDF, sí de
  entrada; los Excel y CSV, no) y estilo del PDF:
  - **Sencillo**: título, datos y tabla.
  - **Institucional (membrete oficial con escudo)**: escudo a la izquierda, organismo y centro a la derecha, fondo blanco
    y tablas en gris.
  - **Institucional con portada azul**: portada, apartados numerados y cifras destacadas, como la memoria anual.

  Con los institucionales aparecen **Nombre del centro** y **Organismo** en Apariencia: rellénalos una vez. En el
  organismo, separa las líneas del membrete con «/» (por ejemplo, «Ministerio / Secretaría General»).

## Registro

Guarda en este equipo cada conexión, cambio de OU, exportación, consulta de contraseñas LAPS o claves
BitLocker y cada modificación, con su resultado. Los cambios que se pueden revertir tienen **Deshacer**.

## Atajos de teclado

| Tecla | Qué hace |
|---|---|
| Ctrl+K | Buscar en todo el dominio |
| / o Ctrl+F | Filtrar en los resultados |
| F1 | Abrir este manual |
| F5 | Repetir la consulta de la vista |
| Alt+1 … Alt+9 | Inicio, Usuarios, Equipos, Grupos, OUs, LAPS, BitLocker, Salud, Masivas |
| ↑ ↓ Inicio Fin | Moverse por las filas |
| Intro | Abrir la fila en el panel |
| Espacio / Ctrl+A | Marcar la fila / todas |
| Mayús+↑↓, Mayús+clic | Seleccionar un rango |
| F2 o doble clic | Editar la celda |
| Menú o Mayús+F10 | Menú de la fila |
| Ctrl+T, Ctrl+W, Ctrl+Tab | Nueva pestaña, cerrar, siguiente |
| Ctrl+Z | Deshacer el último cambio |
| Ctrl + / Ctrl − / Ctrl 0 | Letra más grande, más pequeña o normal |
| Esc | Quitar la selección, cerrar menús o el panel |
| ? | Lista de atajos |

## Problemas frecuentes

- **«Sin conexión»**: pulsa el aviso de la barra de estado, abajo a la izquierda, para reintentar. Si el DC rechaza LDAP sin cifrar,
  activa **Usar LDAPS** en Ajustes.
- **No aparecen mis equipos**: probablemente estén en otra OU o en el contenedor *Computers*. Añádela a tu
  ámbito.
- **Una opción sale en gris**: tu delegación no incluye ese permiso. Pasa el ratón por encima para ver el
  motivo.
- **«Último inicio» parece antiguo**: es el valor replicado. Usa **Último inicio real**.
