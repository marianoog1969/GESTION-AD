# Consola AD

Herramienta de escritorio para **consultar** Active Directory (y, en fases siguientes, administrar la OU delegada).
Rust + Tauri 2. Se conecta al dominio de la sesión de Windows con Kerberos: no pide servidor ni contraseña.

## Qué hace esta primera versión (fase 1)

- **Primer arranque**: detecta el dominio (DsGetDcName), autentica con Kerberos (SSPI), lista las OUs marcando
  dónde tienes permisos de escritura (`allowedChildClassesEffective` / `allowedAttributesEffective`) y comprueba la
  OU elegida: nº de objetos, si puedes desbloquear, forzar cambio de contraseña, habilitar/deshabilitar y crear objetos.
- **Listados** de usuarios, equipos, grupos y OUs. Ámbito: tu OU (por defecto), todo el dominio (solo lectura) u otra OU.
  Los objetos fuera de tu OU llevan un candado.
- **Consultas rápidas**: bloqueados, deshabilitados, contraseña no caduca, contraseña caducada, inactivos (+N días),
  nunca iniciaron sesión, creados en 30 días, cuentas con caducidad, contraseña no requerida; equipos inactivos,
  servidores, Windows 10/11, con delegación; grupos vacíos, de seguridad/distribución, sin responsable.
- **Constructor de filtros** visual (todas/alguna condición; texto, fechas, banderas de cuenta, pertenencia a grupo
  directa o anidada) y **filtro LDAP avanzado**. **Consultas guardadas**.
- **Último inicio real**: `lastLogon` no se replica, así que se pregunta a todos los DC (en la ficha y para un listado entero).
- **Búsqueda global Ctrl+K** en todo el dominio.
- **Ficha** de cada objeto: resumen, grupos, miembros (con rangos para grupos grandes), último inicio por DC y todos los atributos.
- **Columnas** elegibles por tipo, ordenación, filtro rápido en resultados, paginación LDAP.
- **Exportación** CSV (UTF-8, `;`, apto para Excel en español), Excel (.xlsx con tabla) y PDF (A4 apaisado).
  El estilo del PDF es intercambiable (`PdfStyle`); hay sencillo, institucional con membrete e institucional con portada.
- **Registro** local de conexiones, cambio de OU y exportaciones.
- Modo claro/oscuro.

## Fase 2 (en curso)

- **LAPS** (0.2.0): Windows LAPS (en claro y **cifrada con DPAPI-NG**, descifrada por Windows con tu cuenta, con
  historial) y LAPS heredado (`ms-Mcs-AdmPwd`). Pestaña LAPS en la ficha de equipo (mostrar, copiar con borrado del
  portapapeles a los 30 s, forzar cambio) y listado con variante, caducidad y estado. Cada consulta de contraseña
  queda en el Registro.
- **BitLocker** (0.2.1): búsqueda de claves de recuperación por ID de clave (los primeros caracteres que muestra la
  pantalla de recuperación) o por nombre de equipo; listado de equipos del ámbito con nº de claves y los que no tienen
  copia en AD; pestaña BitLocker en la ficha de equipo. Las claves están ocultas y cada lectura queda en el Registro.
- **Administración** (0.2.2) en la ficha, solo para objetos de tu ámbito: desbloquear, restablecer contraseña
  (generada de 16 caracteres o escrita; obligar a cambiarla; desbloquear a la vez), habilitar/deshabilitar usuarios y
  equipos, y editar campos de texto (descripción, cargo, departamento, teléfono, correo…). Los botones se activan
  según tus permisos efectivos; si AD rechaza algo se muestra el motivo. Todo queda en el Registro (con valor anterior
  y nuevo en las ediciones; nunca la contraseña).
- **Sesiones abiertas** (0.2.3): pregunta a cada equipo habilitado del ámbito quién tiene sesión
  (`NetWkstaUserEnum`, en paralelo, descartando en 1,5 s los que no responden en el puerto 445). Vista por equipo y por
  usuario, pestaña «Sesiones» en la ficha de equipo y «Equipos con sesión» en la de usuario. Necesita que tu cuenta sea
  administradora en los equipos.
- **Altas** (0.2.4): «Nuevo usuario» (nombre, apellidos, cuenta propuesta, UPN, datos de organización; contraseña
  generada o escrita; se crea deshabilitado, se le pone la contraseña y se habilita) y «Nuevo equipo» (cuenta de equipo
  preparada para unirlo al dominio con ese nombre). Solo en OUs de tu ámbito; las OUs donde tu delegación permite crear
  salen primero. Queda en el Registro.
- **Salud del ámbito** (0.2.5): indicadores de usuarios (bloqueados, inactivos, nunca iniciaron sesión, contraseña
  caducada / caduca en 14 días / debe cambiarla / no caduca / no obligatoria, cuenta caducada, deshabilitados), equipos
  (inactivos, contraseña de equipo sin renovar, SO sin soporte, Windows 10, sin LAPS, LAPS caducada, sin clave
  BitLocker, deshabilitados) y grupos (vacíos, sin responsable), más reparto de sistemas operativos. Cada indicador se
  pulsa para ver la lista, abrir fichas y exportar.
- **Acciones masivas** (0.2.6): desde un CSV (UTF-8 o ANSI de Excel; separador `;`, `,` o tabulador) o pegando
  columnas: desbloquear, habilitar/deshabilitar, restablecer contraseñas (del CSV o generadas), cambiar campos (una
  columna por campo), añadir/quitar de un grupo, crear usuarios o equipos en una OU del ámbito y forzar cambio LAPS.
  Primero se comprueba cada línea sin tocar nada; después se aplica. Hasta 5.000 líneas, cada cambio va al registro y
  las contraseñas generadas solo se guardan en Excel cifrado.
- **Interfaz 0.3.0**:
  - **Inicio** con resumen del ámbito: cuentas bloqueadas (con «Desbloquear»), contraseñas caducadas o a punto de
    caducar, usuarios y equipos inactivos, equipos sin LAPS y actividad reciente; cada indicador abre su lista.
  - **Panel lateral**: al pulsar una fila la ficha se abre a la derecha sin salir de la lista (botón para pasar a
    pantalla completa; Esc lo cierra).
  - **Menú con clic derecho** (o tecla Menú / Mayús+F10) en las filas: desbloquear, restablecer contraseña, LAPS,
    BitLocker, sesiones, habilitar/deshabilitar, editar campos, copiar nombre o DN.
  - **Árbol de OUs** fijo en la barra lateral: pulsar una OU muestra lo que hay directamente en ella (casilla
    «Incluir subOU»); con clic derecho, ver usuarios/equipos/grupos, administrarla o añadirla al ámbito.
  - **Selección múltiple** con Ctrl/Mayús+clic, casillas, Espacio o Ctrl+A, y acciones sobre todas (desbloquear,
    habilitar, deshabilitar, copiar, exportar la selección).
  - **Atajos**: Ctrl+K buscar, / o Ctrl+F filtrar, F5 repetir la consulta, Alt+1…9 secciones, flechas e Intro en las
    tablas, Ctrl+Z deshacer, ? para ver la lista.
  - **Avisos** con icono, botón de cerrar y **Deshacer** en los cambios reversibles (habilitar/deshabilitar, editar
    campos, quitar o añadir OUs al ámbito, cambiar de OU, borrar una consulta guardada). Desbloquear y restablecer
    contraseña no se pueden deshacer.
- **Interfaz 0.4.0**:
  - **Columnas**: arrastra el borde de una cabecera para cambiar el ancho (doble clic: automático) y la cabecera
    entera para cambiar el orden. Se recuerda por tipo de objeto.
  - **Pestañas de trabajo** encima de la cabecera: cada una guarda su vista, filtros, selección y ficha. Ctrl+T
    duplica la vista actual, Ctrl+W cierra, Ctrl+Tab cambia; clic central en una fila la abre en pestaña nueva.
  - **Edición en la tabla**: doble clic o F2 en correo, departamento, cargo, empresa, oficina, teléfono, móvil,
    nº de empleado, descripción o ubicación (solo objetos de tu ámbito). Intro guarda, Esc cancela, con Deshacer.
  - **Arrastrar y soltar**: filas (o la selección) sobre una OU del árbol para moverlas, o sobre la ficha de un
    grupo para añadirlas. También «Mover a otra OU…» y «Añadir a un grupo…» en el clic derecho. Con Deshacer.
    Origen y destino tienen que estar en tu ámbito; queda en el Registro (`admin_move`, `admin_group_member`).
  - **Favoritos e historial**: ☆ en la ficha o en el clic derecho (también OUs del árbol). Se ven en Ctrl+K sin
    escribir y en Inicio.
  - **Apariencia** (Ajustes): densidad compacta y tamaño de letra de 12 a 17 px.
  - **Comparar dos objetos**: selecciona dos filas y «Comparar los dos», o «Comparar con…». Muestra campos distintos
    y grupos de cada uno, con botón para igualar los grupos que faltan.
  - **Campana de avisos**: cada pocos minutos (configurable) busca cuentas bloqueadas nuevas en tu ámbito y avisa.
- **2.0.0**: pantalla de arranque fija de 2 segundos con el autor, PDF institucional con membrete oficial (el de portada azul queda como opción), PDF que se abren al generarse y tamaño de letra con Ctrl +, Ctrl − y Ctrl 0.
- **1.9.0**: interfaz con menos botones: barra lateral de 12 entradas con contadores y pestañas, una sola fila de botones en las listas (Consultas, Guardados, Vista, Exportar), fechas relativas, ficha con editar y copiar por campo y paso al siguiente, y Salud, LAPS, BitLocker y Bloqueos resumidos.
- **1.8.2**: repaso de la interfaz: barra de selección que no tapa ventanas ni la ficha, pestañas de la ficha siempre a la vista, contrastes del modo oscuro y del tema institucional, ventanas pequeñas y foco de teclado.
- **1.8.1**: Acerca de enseña el autor de la herramienta (texto fijo).
- **1.8.0**: aspecto profesional: marco acoplado (barra lateral con nombres, buscador en la barra de título, barra de estado), tablas densas, Inicio como lista «Requiere atención», ficha con tres acciones y «Más», y Exportar en un menú.
- **1.7.1**: el nombre del centro y del organismo se toman solo de Ajustes.
- **1.7.0**: aviso de versiones nuevas publicadas en GitHub Releases (marca en la cabecera, notas y enlace; no descarga nada). Si el repositorio fuera privado, admite un token de solo lectura guardado en el Administrador de credenciales de Windows. Pantalla «Acerca de» con la versión y «Buscar actualización».
- **1.6.1**: el botón «Nuevo usuario» vuelve a empezar por la elección de plantilla, y «Guardar como plantilla» ya no deja el asistente abierto.
- **1.6.0**: vista «Bloqueos y fallos» (inicios erróneos en todos los controladores y equipo de origen de cada bloqueo) y filtros guardados unificados.
- **1.5.5**: quitada la Papelera (restaurar borrados).
- **1.5.0**: Papelera: lista los usuarios y equipos borrados del ámbito que siguen en la papelera de reciclaje de AD y los restaura (a su OU o a otra) por LDAP.
- **1.4.0**: cambios en AD de las últimas 24 h y contraseñas que caducan en 14 días (Inicio), origen de un bloqueo (eventos 4740 del PDC e intentos por controlador), acceso efectivo con grupos anidados y hoja de entrega de la cuenta en PDF.
- **1.3.0**: PDF institucional (portada, cabecera del centro, apartados y cifras) e informe de salud completo en PDF, copia local de las listas, informes programados a una carpeta, deshacer desde el Registro, pestaña Historia en la ficha, avisos de Windows y editar campos de varios usuarios a la vez.
- **1.2.0**: aspecto moderno (3): barra flotante de selección, tarjeta al pasar el ratón, agrupar por columna, ficha con franja y aro de estado, acciones en Ctrl+K.
- **1.1.0**: vista dividida con usuarios y grupos de tu OU; soltar usuarios sobre cualquier grupo de la lista los añade a ese grupo; casilla «Con subOUs».
- **1.0.0**: primera versión mayor. Nueva numeración: tras la x.9 se pasa a la siguiente mayor (1.9 → 2.0.0).
- **0.12.1**: tabla de novedades por fechas al principio del manual (F1 › Novedades por fecha).
- **0.12.0**: plantillas de alta a partir de un usuario existente («Crear plantilla desde este usuario») y «Nuevo usuario como este» (copia OU, campos de puesto y grupos).
- **0.11.0**: borrar usuarios y equipos (clic derecho, ficha o selección múltiple), escribiendo BORRAR para confirmar; respeta los permisos delegados y queda en auditoría.
- **0.10.0**: aspecto moderno (2): barra de búsqueda centrada, paneles flotantes de cristal, tabla sin rejilla con acciones al pasar el ratón, esqueletos de carga, Inicio tipo bento, oscuro profundo y barra lateral flotante.
- **0.9.0**: aspecto moderno: ventana sin marco con Mica (Windows 11), tarjetas redondeadas, barra lateral plegable (Ctrl+B), animaciones, avatares con iniciales, minigráficos en Inicio, color de acento y modo claro/oscuro como Windows.
- **0.8.0**: tema institucional (colores del CIS y nombre del centro arriba), vista dividida (dos listas, arrastrar para mover o añadir a grupo), exportaciones directas a Descargas con «Abrir» y «Abrir carpeta».
- **0.7.1**: tour guiado la primera vez (repetible desde el Manual y la lista de atajos).
- **0.7.0**: equipos: consultas (sin soporte, sin BitLocker, LAPS caducado, nunca unidos, duplicados), limpieza de obsoletos en dos pasos, restablecer cuenta de equipo, historial de sesiones.
- **0.6.0**: filtros por columna, chips de estado que filtran, resumen en la ficha, vistas guardadas, listas vacías que explican el motivo, confirmación con lista, asistente de alta con plantillas, progreso y cancelar.
- **0.5.1**: consultas rápidas agrupadas por temas en menús desplegables.
- **0.5.0**: pantalla de arranque con el estado de la conexión; «Añadir a un grupo…» y «Quitar» en la ficha
  (pestaña *Miembro de* y recuadro *Administración*), «Quitar de un grupo…» en el clic derecho; **manual de uso**
  dentro de la app (F1 o «Manual») y en [docs/MANUAL.md](docs/MANUAL.md). Tras editar el manual, ejecuta
  `node tools/manual.mjs` para copiarlo a la interfaz.
- **Exportaciones con secretos**: solo a Excel cifrado con contraseña (cifrado Agile de Office, AES-256/SHA-512).

Pendiente: caché SQLite.

## Ejecutar sin instalar

En un equipo **unido al dominio** e iniciando sesión con tu cuenta del dominio:

1. Copia `consola-ad.exe` y `WebView2Loader.dll` en la misma carpeta.
2. Ejecuta `consola-ad.exe`. Necesita WebView2 (viene con Windows 10/11 actualizados).

Datos locales: `%APPDATA%\ConsolaAD\ConsolaAD\data\` (`config.json` y `consola-ad.db`).

## Compilar

Requisitos en Windows: Rust estable (MSVC) y, para el instalador, `cargo install tauri-cli --version "^2"`.

```powershell
cargo test -p adcore            # pruebas del núcleo
cargo build --release -p consola-ad   # ejecutable en target\release\consola-ad.exe
cd src-tauri; cargo tauri build       # instaladores MSI y NSIS en target\release\bundle
```

Desde Linux se puede compilar el .exe con MinGW:

```bash
rustup target add x86_64-pc-windows-gnu   # y apt install mingw-w64
cargo build --release -p consola-ad --target x86_64-pc-windows-gnu
```

No hay GitHub Actions: los instaladores se generan en local con `cargo tauri build`.

## Ver la interfaz sin dominio

Sirve la carpeta `ui/` (por ejemplo `python -m http.server` dentro de `ui`) y abre `index.html` en el navegador:
sin Tauri arranca en **modo demostración** con datos ficticios.

## Estructura

```
crates/adcore/   núcleo: descubrimiento, conexión LDAP/Kerberos, filtros, consultas, exportación, SQLite
  src/discovery.rs   DsGetDcName + usuario de la sesión
  src/client.rs      conexión, búsquedas paginadas, OUs y permisos, fichas, último inicio real
  src/attrs.rs       catálogo de columnas y campos de filtro
  src/filter.rs      condiciones → filtro LDAP (con escapado RFC 4515)
  src/predefined.rs  consultas rápidas
  src/export/        CSV, Excel, PDF (PdfStyle)
  src/store.rs       consultas guardadas y registro
src-tauri/       app de escritorio (órdenes que llama la interfaz)
ui/              interfaz (HTML/CSS/JS sin dependencias); ui/js/mock.js = datos de demostración
```

## Seguridad

- Kerberos con **sellado** en LDAP 389, o LDAPS 636 (Ajustes) si el DC lo exige.
- No se guardan credenciales. Todo lo que viene de AD se pinta como texto (sin HTML).
- Los CSV neutralizan fórmulas (`=`, `+`, `-`, `@`).

## Desarrollo fuera de Windows

`AD_DOMAIN`, `AD_SERVER` y, opcionalmente, `AD_BIND_DN` / `AD_BIND_PW` (bind simple) permiten probar contra un DC de laboratorio.
