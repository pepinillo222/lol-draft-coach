# Contexto del proyecto Draft Coach

Resumen para continuar el proyecto en otro chat.

## Objetivo

Sustituir a Itero con una app propia para League of Legends. Lo prioritario:
1. **Recomendar campeones según el draft** (imprescindible).
2. **Recomendar builds según el draft rival** (imprescindible).
3. Plan de partida con IA (opcional, "muy wai").
4. Coaching post-partida (interesante, menos prioritario).

Requisitos:
- Ventana aparte en otra pantalla (tengo 3). Nada dentro de la partida: ni overlay ni consejos en tiempo real.
- **Sin pagar API de Claude**. La IA tiene que ser **local**.

## Jugador

- Riot ID: **Pepinillo#222**, servidor **EUW**.
- SoloQ: Platino I (unas 1265 partidas, 50% de victorias). Flex: Plata IV.
- Toplaner. Campeones con más maestría: Mordekaiser (493k), Gwen (292k), Sett (266k), Ornn (195k), Rell (187k), Darius (186k), Renekton (137k), Malphite (116k).
- PC: Windows, **RTX 3060 Ti de 8 GB**.

## Repositorio

- https://github.com/pepinillo222/lol-draft-coach. Ramas `main` y `base-draftgap` (las dos iguales ahora mismo).
- Es un fork de **DraftGap** (https://github.com/vigovlugt/draftgap, licencia MIT, hay que mantener el crédito).
- Stack: Tauri v2 (Rust) + SolidJS + TypeScript + Tailwind, con Bun como gestor de paquetes. Monorepo:
  - `packages/core`: lógica (draft, ratings, builds, pool personal).
  - `apps/frontend`: interfaz y app de escritorio (`src-tauri` es la parte en Rust).
  - `AGENTS.md`: guía de estilo y comandos del proyecto.
- Instalador de Windows: GitHub, **Actions → Release → Run workflow** en `main`. El `.exe` aparece en **Releases**.
  - Si se sube una etiqueta `v*` también se lanza, pero desde las sesiones en la nube de Claude no se pueden subir etiquetas.
- Comprobaciones antes de subir cambios:
  - `bun run typecheck` en la raíz
  - `bun test` en `packages/core`
  - `bun x eslint src` y `bun run build` en `apps/frontend`
  - `cargo test` en `apps/frontend/src-tauri`

## Cómo funciona DraftGap (la base)

- Sugiere campeones combinando el winrate del campeón, los matchups contra cada rival y las sinergias con cada aliado. Usa un sistema de "ratings" tipo Elo y luego lo convierte a winrate (`packages/core/src/rating/ratings.ts`, `draft/suggestions.ts`, `draft/analysis.ts`).
- Estadísticas del draft: se descargan a diario del servidor público de DraftGap (`https://bucket.draftgap.com/datasets/v5/...`), que a su vez las saca de lolalytics.
- Lee la selección de campeones desde la API local del cliente del LoL (LCU) mediante comandos Rust en `src-tauri/src/main.rs`.
- Análisis de builds por campeón (`packages/core/src/builds/`): objetos, runas, hechizos y orden de habilidades, más datos por enfrentamiento contra cada rival. Todavía **no** recomienda builds según la composición rival (fase 3).
  - Está detrás de las funciones beta: se activa escribiendo `DANGEROUSLY_ENABLE_BETA_FEATURES` en el buscador; aparece la pestaña **Builds**.
  - **Los datos de builds sí salen de lolalytics directamente, desde el PC del jugador** (decidido por el jugador). La API antigua (`ax.lolalytics.com/mega`) dejó de existir (404), así que ahora se lee la página pública de builds (`lolalytics.com/lol/<campeón>/build/` y `.../vs/<rival>/build/`) a través del comando Rust `lolalytics_get` (la webview no puede por CORS) y se interpreta en `builds/lolalytics.ts`. Si lolalytics cambia su web, esta parte puede romperse.
  - Notas de lolalytics: el parche actual se pide sin `patch` (no acepta `26.23`); `region=all` hace que las páginas de enfrentamiento den 404.

## Lo que ya está hecho (v0.1.0)

1. **Cambio de nombre** a "Draft Coach" (`com.pepinillo222.draftcoach`). Quitado el actualizador automático, que apuntaba a DraftGap. El workflow de Release solo genera el instalador de Windows.
2. **Pool personal** (la app ya está instalada en mi PC):
   - `packages/core/src/personal/pool.ts` (con tests): calcula un rating personal por campeón y rol.
     - Rendimiento: winrate propio con ese pick frente a mi media, suavizado con 30 partidas "medias" para que pocas partidas no pesen demasiado.
     - Penalización por poca experiencia: hasta -35 puntos, se reduce con la maestría y las partidas jugadas.
   - `packages/core/src/personal/riot.ts`: servidores de Riot (euw1 → europe, etc.) y lectura del Riot ID.
   - `src-tauri/src/main.rs`, comando `riot_api_get`: llama a la Riot API desde Rust, porque la webview no puede por CORS. Solo admite servidores `*.api.riotgames.com` y rutas `riot/...` o `lol/...`, y gestiona el error 429.
   - `apps/frontend/src/contexts/PersonalPoolContext.tsx`:
     - Lee mis últimas 100 partidas de SoloQ (cola 420) y mi maestría.
     - Guarda un resumen de cada partida en IndexedDB para no repetir descargas.
     - Espacia las peticiones 1,25 s, por el límite de 100 peticiones cada 2 minutos de la key personal.
     - Se actualiza cada 15 minutos y descarta los remakes.
     - Coge mi Riot ID del cliente del LoL si está abierto; si no, usa el de los ajustes. Con él pide el PUUID a account-v1: el `puuid` del cliente es un UUID de 36 caracteres que la Riot API no acepta (da 400).
   - Ajustes → "Mi pool" (`components/dialogs/PersonalPoolSettings.tsx`): API key, Riot ID, servidor y modo (Off / Priorizar mi pool / Solo mi pool).
   - Tabla de sugerencias (`components/draft/DraftTable.tsx`):
     - Columna **"Tú"**: ajuste personal en %, con detalle al pasar el ratón.
     - Columna **"Para ti"**: rating del draft más el rating personal.
     - La tabla se ordena por "Para ti".

**Sin probar todavía con la app real**: la carga del pool contra la Riot API y que las columnas se vean bien. Es lo primero que hay que comprobar.

## Riot API

- App aprobada en developer.riotgames.com: "Personal Draft Coach" (App ID 913829), **key personal que no caduca**. Está en la página de la app, no en el panel principal; la del panel es de desarrollo y caduca cada 24 horas.
- La key va en la cabecera `X-Riot-Token`. Se usan dos servidores: `europe.api.riotgames.com` (cuenta y partidas) y `euw1.api.riotgames.com` (maestría y rango).
- En la app, la key se pega en Ajustes → Mi pool. **Nunca se escribe en el chat.**
- En el entorno en la nube de Claude (entorno "Default") la key está guardada como secreto para esos dos servidores. Si caduca o se cambia, hay que actualizarla en la configuración del entorno, en "Network secrets".

## Próximos pasos

Fases acordadas con el jugador (29/11/2026):

1. **Probar lo que hay.** Hecho en parte: el pool personal funciona en la app real (100 partidas, columnas "Tú" y "Para ti"); la selección de campeones contra bots se lee bien. Las builds estaban rotas (API de lolalytics caída) y se han arreglado en la rama `fix/builds-lolalytics`, pendiente de probar en la app.
   - A vigilar: el pool da mucho peso a muestras pequeñas (Dr. Mundo +4,3 con 4 partidas). Valorar subir el suavizado.
2. **Importar al cliente** la página de runas recomendada (y hechizos y set de objetos). Hoy la app solo lee del cliente; hay que añadir escritura vía LCU (`lol-perks/v1/pages`).
3. **Varias builds recomendadas, mínimo 4**, en la vista de builds:
   - 2 estándar: lo típico del campeón (estilo u.gg / lolalytics).
   - 2 situacionales, estilo Itero, mirando ambos equipos: perfil de daño rival (AD/AP/verdadero; DraftGap ya tiene `damage-distribution`), antiheal, tanques (penetración, daño porcentual), mucho control (tenacidad, QSS) o asesinos (Zhonya, armadura), y datos por enfrentamiento. Si hay una fuente usable, builds de proplayers para opciones menos típicas (ahora no hay ninguna).
   - **Hecho (rama `feat/build-options`, v0.1.6):** panel "Recomendado" con 4 pestañas en `builds/build-options.ts`: Popular (lo más jugado), Mejor winrate (mejor valorado entre lo que juega ≥5%, con los enfrentamientos), Contra este equipo (mantiene el primer objeto de la mejor build y dedica un hueco a cada necesidad: antiheal si hay curanderos, RM/armadura si ≥55% del daño rival es de ese tipo, penetración contra 2+ tanques; también cambia las botas) y Alternativa (opciones jugadas ≥1% distintas de la mejor). Las etiquetas de objetos y clases de campeón salen de Data Dragon; los curanderos son una lista fija en el código. Después (v0.1.7): cada build es AP o AD según su primer objeto (no mezcla), "Contra este equipo" también responde a 2+ asesinos (armadura) y a 3+ tanques o supports (tenacidad; las botas siguen el daño dominante antes que la tenacidad), y botón "Importar objetos" que crea o reemplaza el set "DC: <campeón>" sin tocar los demás sets del cliente. Pendiente: builds de proplayers (sin fuente).
4. **Plan de partida con IA local**:
   - Ollama en el PC, modelo de unos 8B cuantizado a 4 bits (por ejemplo Qwen 3 8B, unos 5 GB, cabe en la 3060 Ti).
   - La app calcula todo (matchup, perfil rival, condiciones de victoria) y el modelo solo lo redacta. Botón "Plan de partida" en la selección de campeones.
   - Descargar el modelo de la gráfica al empezar la partida para no perder FPS.
   - Diseñarlo para poder cambiar de proveedor más adelante (Claude por API) si algún día interesa, pero **por defecto, local y gratis**.
5. **Coaching post-partida y general**: análisis de cada partida con los timelines de match-v5 (oro, CS y muertes por fase) y un resumen de las últimas partidas con qué debe mejorar el jugador.

## Desarrollo en el PC del jugador

- Repo clonado en `D:\lol-draft-coach` (remoto `upstream` = DraftGap original). Instalados Git, Bun, Rust y Visual Studio Build Tools (C++).
- Las pruebas reales (cliente del LoL, selección de campeones) solo se pueden hacer en el PC.

## Notas

- Riot: el coaching post-partida está bien visto; los consejos en tiempo real dentro de la partida son zona gris. Desde octubre de 2026 Riot bloquea el acceso a memoria del juego a apps no aprobadas. Nosotros solo usamos la API local del cliente y la Riot API oficial.
- Desde la nube de Claude no se puede descargar `bucket.draftgap.com` ni `ddragon.leagueoflegends.com`. Para probar con datos reales, habría que añadir esos servidores a la red del entorno o probar en el PC.
