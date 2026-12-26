# PokeCatch Coach

Recomendador de equipos para [PokeCatch Online](https://pokecatch-online.app/): carga **tu propia partida** con un clic y te dice qué Pokémon de tu colección llevar contra cada enemigo poderoso del juego.

- **Raids de hoy**: el jefe diario de cada región y tus 2 mejores Pokémon para él.
- **Mega-raid**: el jefe de esta semana y el de la próxima, con combates reales del motor del juego para su **raid de captura**, su **captura shiny** y su **Élite I–V** (y cuántos combates harían falta de media para capturarla).
- **Jefe del bloque**: el jefe del día en cada escalón, con tu mejor equipo de 10.
- **Jefe mundial**: tus 6 Pokémon más potentes, sin repetir especie (como exige el juego).
- **Torre**: el equipo que mejor cubre a los rivales posibles de una planta (por nivel y tipo).
- **Legendarios y Élite**: cada zona legendaria, los legendarios errantes (Raikou, Entei, Suicune, Latias, Latios, Mesprit, Tornadus, Thundurus) y las megas legendarias, en normal, en Élite I–V o en la captura shiny que se abre después de la Élite V. Prueba varios equipos con **combates reales del motor del juego** y te da el que más gana, con su probabilidad de victoria real.
- **Todas las Élite V**: tu mejor equipo y su probabilidad de victoria contra cada legendario, errante y mega legendaria en Élite V o en su captura shiny (con los combates que harían falta de media para capturarlo), todos de una vez con combates reales (unos 80 por legendario, para que vaya rápido) y un resumen de a cuántos ganas. Desde cada fila se abre su análisis completo.
- **Simulador**: eliges el combate y el equipo con un buscador (o te lo sugiere), subes a mano el rango de cada Pokémon hasta donde podrías llegar y simula cientos de combates reales.
- **Mi colección**: cambia a mano el rango o el nivel de tus Pokémon, añade los que captures y quita los que ya no tengas, sin volver a cargar la partida. Los cambios se guardan en tu navegador y se usan en todas las pestañas; al cargar de nuevo la partida desde el juego se sustituyen por los datos reales.
- **Cualquier Pokémon**: eliges el rival y su nivel.
- **Comparar equipos**: en cada pestaña, tu propio equipo (con el rango que quieras para cada uno) frente al sugerido, en las mismas condiciones: combates reales con la misma secuencia de azar en legendarios, Élite y mega-raid, y las fórmulas del juego en el resto.
- **¿A quién subo de rango?**: en las raids, la mega-raid, el jefe del bloque, los legendarios y la Élite, prueba a subir a rango 5 a cada Pokémon de tu equipo y a los mejores del banquillo, uno cada vez, y te dice cuál mejora más tus victorias. En la Élite y los legendarios lo hace con combates reales, todos con la misma secuencia de azar para que la comparación sea justa (y con la regla del juego de que en la Élite cada rango por encima de su nivel solo cuenta un 10 %).
- **Mejor equipo a rango 5**: debajo de tu mejor equipo actual, el equipo que tendría más posibilidades si todos tus Pokémon estuvieran a rango 5 (con las reglas del combate, como el límite de un legendario en la Élite), con su probabilidad de victoria y a quién tendrías que subir.
- **Con o sin legendarios**: en cada pestaña puedes pedir el equipo sugerido sin legendarios ni singulares.

Proyecto de fans, sin relación con PokeCatch Online ni con The Pokémon Company.

## Cómo se usa

1. Abre la web del Coach y arrastra el botón **PokeCatch Coach** a la barra de marcadores.
2. Entra en el juego, inicia sesión y espera a que cargue tu partida.
3. Pulsa el marcador: se abre el Coach con tu partida cargada.

En el móvil (Chrome para Android) no hay barra de marcadores: la web explica cómo crear el marcador copiando su código, y se usa escribiendo su nombre en la barra de direcciones y tocándolo en las sugerencias. Hay que abrir el juego en el navegador, no en la app instalada.

También se puede subir el archivo de la partida a mano (la web explica cómo exportarlo).

### Privacidad

- No hay servidor: tu partida se procesa **solo en tu navegador** y se guarda en su almacenamiento local para que no tengas que cargarla cada vez. El botón «Olvidar partida» la borra.
- No se pide ninguna contraseña ni token. El marcador lee la copia de la partida que el juego guarda en tu navegador (`localStorage['gachamon-save-v1']`), la comprime y abre el Coach en la misma pestaña con la partida en el fragmento de la dirección (`#partida=…`). El fragmento nunca se envía a ningún servidor y el Coach lo borra de la dirección en cuanto lo lee. Así funciona también en el móvil, donde Chrome congela las pestañas en segundo plano.
- Peticiones externas: el archivo diario público del juego (jefes de raid, mega-raid y bloque) y, solo si usas los combates reales, el código del juego (ver abajo).

¿Por qué no hay un botón de «iniciar sesión con tu cuenta del juego»? El inicio de sesión del juego (Google o Discord a través de Supabase) solo devuelve al jugador a las direcciones que autoriza su desarrollador, y manejar los tokens de sesión de otros jugadores sería un riesgo para sus cuentas. El marcador consigue lo mismo sin tocar credenciales.

## Cómo calcula

El motor (`src/engine.js`) reproduce las fórmulas que el propio juego usa en su código:

| Qué | Función del juego |
| --- | --- |
| Estadísticas (nivel, shiny + Pokédex shiny, rango, gustos) | `Game.statsOf` |
| PS máximos | `Game.maxHp` |
| Daño esperado del mejor movimiento | `Adventure.ls` |
| Lo que pega un jefe (golpe + contraataque + ráfaga) | `Adventure.Vs` |
| Valor de un Pokémon contra un rival | `Adventure.counterParts` (el del equipo automático del juego) |
| Equipo contra un rival | `Adventure.counterTeam` |
| Jefe mundial | `WorldBoss.power` / `autoTeam` |
| Jefe del bloque | `BlocBoss.bossAt` (+ una estimación de su simulación) |
| Probabilidad de victoria | `Adventure.winChance` (serie de duelos simulada 2.000 veces) |
| Reglas de equipo: una sola mega, sin repetir Pokémon (especie + shiny); en la Élite, como mucho un legendario | `Game.beingOf`, `ELITE.LEGENDS` |

`tools/verify-against-game.mjs` lo comprueba contra el juego real: con una partida de prueba, las estadísticas, PS y potencias salen idénticas y el valor de counter coincide al 0,01 % (contra rivales normales, jefes de raid, zonas legendarias y Élite).

La probabilidad de victoria usa el mismo modelo de duelos que el juego y coincide con su `winChance` dentro del margen de su propio azar (±1,5 %). Es el modelo simplificado del juego: no tiene en cuenta los PS extra de los jefes ni la ayuda de tus aliados en las raids.

### Combates reales (Legendarios, Élite y Simulador)

Para estas pestañas el Coach no estima: ejecuta **el propio código del juego** dentro de tu navegador y juega combates completos con su motor (`Game.sandbox` + `Adventure.startZone` + `Adventure.step`). Así cuentan todas las mecánicas (ráfagas, rabia del jefe, estados, resistencias de la Élite, el 10 % de los rangos por encima del nivel de Élite…).

- `src/realsim.js` descarga `boot.js` del juego (como mucho cada 6 h) y su bundle (unos 4,4 MB, **una sola vez por versión del juego**: se guarda en la caché del navegador).
- El juego corre en `sim.html`, un iframe con `sandbox="allow-scripts"` (origen opaco) y una CSP que **bloquea toda la red**: no puede hablar con su servidor, ni ver tu sesión, ni guardar nada. Recibe una copia de tu partida en memoria.
- Al bundle se le aplican unos retoques mínimos: exponer su espacio de nombres y dejar jugar cualquier zona o nivel de Élite aunque no lo tengas desbloqueado (también las megas legendarias que no has capturado o que ya no están). Si no, el juego cortaría esos combates con una «victoria» falsa; y si alguna vez cierra la zona a mitad de combate, el Coach no lo cuenta como victoria y avisa. Si el juego cambia y los retoques no encajan, el Coach lo dice.
- Comprobado contra la página real del juego: el mismo equipo contra Giratina Élite I gana el 90 % en el juego (135/150) y el 92 % en el Coach (183/200).
- Es rápido: unos 8–10 ms por combate. Probar todos los equipos candidatos de una zona lleva unos 5–8 s.

Las demás pestañas usan la estimación rápida del modelo de duelos del juego, que es más optimista.

Lo que es una estimación: el orden del **jefe del bloque** (el juego simula el combate segundo a segundo), la **torre** (las plantas sacan 3 rivales al azar cada semana; el Coach cubre todos los posibles) y la **mega-raid** (el juego no publica todos sus ajustes).

## Datos del juego

`data/game.json` (especies, movimientos, tabla de tipos, configuración y zonas legendarias) se extrae del propio juego con `tools/extract-game-data.mjs`: abre el juego en Chromium sin interfaz y expone su espacio de nombres interno parcheando el bundle al vuelo. La tarea `.github/workflows/update-data.yml` lo repite cada día y hace commit solo si los datos cambian.

Si el juego cambia tanto que el extractor deja de funcionar, el error lo dirá (busca el gancho `a.TYPE_CHART=` en el bundle).

## Desarrollo

```sh
npm install
npx playwright install chromium   # solo para extraer datos o verificar
npm test                          # tests del motor
npm run serve                     # http://localhost:8080
npm run extract                   # actualiza data/game.json
node tools/verify-against-game.mjs ruta/a/pokecatch-save.json
```

Nunca subas una partida real al repositorio: `.gitignore` ya ignora `save*.json`.

## Publicarlo

Es una web estática: vale cualquier alojamiento estático. Con **GitHub Pages**: *Settings → Pages → Deploy from a branch → `main` / root*. En una cuenta gratuita, GitHub Pages solo funciona con repositorios públicos.

El marcador se genera con la dirección desde la que se abre la web, así que cada copia publicada crea su propio marcador.
