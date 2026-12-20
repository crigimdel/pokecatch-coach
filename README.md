# PokeCatch Coach

Recomendador de equipos para [PokeCatch Online](https://pokecatch-online.app/): carga **tu propia partida** con un clic y te dice qué Pokémon de tu colección llevar contra cada enemigo poderoso del juego.

- **Raids de hoy**: el jefe diario de cada región y tus 2 mejores Pokémon para él.
- **Mega-raid**: el jefe de esta semana y el de la próxima.
- **Jefe del bloque**: el jefe del día en cada escalón, con tu mejor equipo de 10.
- **Jefe mundial**: tus 6 Pokémon más potentes, sin repetir especie (como exige el juego).
- **Torre**: el equipo que mejor cubre a los rivales posibles de una planta (por nivel y tipo).
- **Legendarios y Élite**: cada zona legendaria, en normal o en Élite I–V (con el límite de legendarios).
- **Cualquier Pokémon**: eliges el rival y su nivel.

Proyecto de fans, sin relación con PokeCatch Online ni con The Pokémon Company.

## Cómo se usa

1. Abre la web del Coach y arrastra el botón **📥 PokeCatch Coach** a la barra de marcadores.
2. Entra en el juego, inicia sesión y espera a que cargue tu partida.
3. Pulsa el marcador: se abre el Coach con tu partida cargada.

También se puede subir el archivo de la partida a mano (la web explica cómo exportarlo).

### Privacidad

- No hay servidor: tu partida se procesa **solo en tu navegador** y se guarda en su almacenamiento local para que no tengas que cargarla cada vez. El botón «Olvidar partida» la borra.
- No se pide ninguna contraseña ni token. El marcador lee la copia de la partida que el juego guarda en tu navegador (`localStorage['gachamon-save-v1']`) y se la pasa al Coach con `postMessage`, que solo acepta mensajes del origen `https://pokecatch-online.app`.
- La única petición externa es el archivo diario público del juego (jefes de raid, mega-raid y bloque).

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
| Reglas de equipo: una sola mega, sin repetir Pokémon (especie + shiny; en la Élite, especie) | `Game.beingOf` / `speciesOf` |

`tools/verify-against-game.mjs` lo comprueba contra el juego real: con una partida de prueba, las estadísticas, PS y potencias salen idénticas y el valor de counter coincide al 0,01 % (contra rivales normales, jefes de raid, zonas legendarias y Élite).

La probabilidad de victoria usa el mismo modelo de duelos que el juego y coincide con su `winChance` dentro del margen de su propio azar (±1,5 %). Es el modelo simplificado del juego: no tiene en cuenta los PS extra de los jefes ni la ayuda de tus aliados en las raids.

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
