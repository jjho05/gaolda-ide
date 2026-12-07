# Gaolda IDE — Guía Práctica de Flujos de Trabajo

Guía rápida orientada al día a día: cómo sacar el máximo provecho a **Gaolda IDE** sin pelearte con configuraciones ni comandos innecesarios.

---

## 1. Domina los 3 Modos en 10 Segundos

Gaolda te deja cambiar de vista al instante **sin cerrar ni recargar** tu editor ni tus chats:

| Modo | Atajo | Cuándo usarlo |
|---|---|---|
| **IDE + Agents** | `⌘⌥1` / `Ctrl+Alt+1` | Día a día: editor Eclipse Theia + panel lateral acoplable (Agentes, Multi-Terminal PTY, Preview, Specs o Worktrees). |
| **Solo IDE** | `⌘⌥2` / `Ctrl+Alt+2` | Edición pura de código sin distracciones ni dock lateral. |
| **Modo Agents** | `⌘⌥3` / `Ctrl+Alt+3` | Orquestación de tareas, planeación, chats multi-repo y consumo mínimo de RAM (Theia ni siquiera arranca). |

> **Tip:** Abre la **Command Palette** en cualquier momento con **`⌘⇧P` / `Ctrl+Shift+P`** para saltar a cualquier modo, proyecto, panel, tema, hibernación o Modo Offline sin usar el ratón.

---

## 2. Flujo A — Empezar desde Cero sin Ollama ni API Keys (Laptop 8 GB)

1. Abre **Gaolda IDE** y completa el asistente inicial (idioma, tema y carpeta de tu proyecto).
2. Haz clic en **Setup Local en 1 Clic** (en el asistente o en **Ajustes `⌘,` → Modelos (`⌘⌥M`)**):
   - Gaolda detecta tu RAM automáticamente (`Eco` / `Balanced` / `Performance`).
   - Instala `llama-server` y descarga el GGUF óptimo para tu equipo con barra de progreso y verificación SHA-256 (si se corta el internet, reanuda donde se quedó).
3. Observa el **Semáforo de RAM**:
   - **Verde**: cabe holgado con KV-cache.
   - **Amarillo**: cabe justo; recomendable hibernar lo que no uses.
   - **Rojo**: demasiado grande para tu RAM; bloqueado salvo confirmación explícita.
4. **Contextos locales chicos (4K–16K) sin miedo**:
   - En la barra superior verás el indicador **`Ctx 8K · Auto-compact`**.
   - Gaolda compacta automáticamente el historial del agente de forma proporcional al tamaño real de ventana del modelo para que puedas trabajar en proyectos grandes sin errores de límite de tokens.
5. **Ahorro de RAM instantáneo**:
   - Si solo vas a conversar o planear, pulsa **Hibernar IDE** desde `⌘⇧P` o la barra superior (`0 MB` de editor).
   - Cuando termines con un modelo local, `llama-server` se descarga automáticamente tras inactividad (o con **Descargar / Unload**).

---

## 3. Flujo B — Orquestación Multi-Agente con Multi-Terminal PTY (`⌘⌥J`)

Ideal para correr varios CLIs a la vez (`agy`, `opencode`, `claude`, `codex`, `gemini`, `aider` o `shell`) sin que se pisen entre sí:

1. Abre un repositorio Git y pulsa **`⌘⌥J` / `Ctrl+Alt+J`** para abrir el **Multi-Terminal Deck**.
2. Elige tu distribución de pantalla: **`1x1`**, **`2x1`** o **`2x2`**.
3. Activa el toggle **Rama aislada (Worktree)** antes de lanzar cada agente:
   - Gaolda crea un worktree limpio en `.gaolda/worktrees/<taskId>` (oculto vía `.git/info/exclude`, sin tocar tu `.gitignore`).
   - Cada CLI trabaja en su propia rama física sin ensuciar `main`.
4. Haz clic en los botones de la barra superior del Deck (ej. **`agy`** en el panel 1 y **`opencode`** o **`shell`** en el panel 2).
5. Coordina entre agentes abriendo el drawer del **Shared Bus**: todos los worktrees comparten `<repoRoot>/.gaolda/bus/`.
6. Cuando un agente termine:
   - Pulsa **Diff** para inspeccionar cambios reales.
   - Pulsa **Abrir en IDE** para revisar/probar esa rama en Theia (verás un pill en el TopBar para volver a `main` en 1 clic).
   - Pulsa **Merge** para integrar limpio a `main`.
   - *Seguridad automática:* si dejaste cambios sin guardar en `main`, Gaolda frena el merge (`DIRTY_WORKING_TREE`); si surge un conflicto, revierte automáticamente (`MERGE_CONFLICT`) para nunca dejarte el repo roto.

### Personalizar CLIs con Harnesses Globales

Puedes añadir cualquier CLI propio creando un archivo JSON en `~/.gaolda/harnesses/<mi-cli>.json` (sin editar código de Gaolda):

```json
{
  "id": "mi-agente",
  "kind": "custom",
  "displayName": "Mi Agente CLI",
  "command": "mi-cli",
  "ptyArgs": ["--interactive"],
  "structuredArgs": [],
  "promptArgFlag": null,
  "resumeArgFlag": null,
  "protocol": "pty",
  "envAllowlist": ["PATH", "HOME", "TERM", "LANG"]
}
```

> Para overrides específicos de un repositorio (`.gaolda/harnesses/*.json`), Gaolda requiere que primero apruebes el **Trust Grant** del proyecto.

---

## 4. Flujo C — Edición Rápida con Cursor Layer (`⌘⌥K`, `⌘⌥I`, `Tab`) y Rollbacks

1. **Autocompletado inline (`Tab`)**: escribe normalmente en Theia y acepta sugerencias FIM limpias con `Tab`.
2. **Edición puntual (`⌘⌥K`)**:
   - Selecciona un bloque de código en Theia y pulsa `⌘⌥K`.
   - El overlay ya trae pre-cargado tu archivo y selección.
   - Escribe la instrucción, revisa el diff y pulsa **Apply** (o `Escape` para cancelar).
3. **Cambios multi-archivo (`⌘⌥I` — Composer)**:
   - Menciona contexto con `@file:<ruta>`, `@terminal` (se hidrata automático con las últimas líneas del Deck) o `@url:<https://...>`.
   - Revisa cada archivo propuesto y aplica individualmente o con **Apply All**.
4. **¿Te arrepentiste de un cambio aplicado por la IA?**
   - Antes de escribir cualquier archivo, Gaolda guarda automáticamente un snapshot previo en **`<tu-repo>/.gaolda/rollback/`** (conserva los últimos 25 snapshots). Puedes restaurar el archivo original desde ahí en cualquier momento.

---

## 5. Flujo D — Spec-Driven Development (`⌘⌥G`) + Browser Preview (`⌘⌥P`)

1. Abre **Grafo de Specs (`⌘⌥G`)**:
   - Si el proyecto aún no tiene specs, crea un plan inicial en 1 clic (se guardan como Markdown estándar en `.gaolda/specs/*.md`, 100% versionables en Git).
   - Edita el Markdown desde Theia o desde el panel: ambos se mantienen sincronizados.
2. Cambia a modo **DAG**:
   - Gaolda valida el orden topológico y marca en rojo si creaste una dependencia circular.
   - Pulsa **Despachar listas** para lanzar workers reales en worktrees aislados respetando tu perfil de RAM (`Eco: 1`, `Balanced: 2`, `Performance: 4`).
3. Abre **Vista Previa Web (`⌘⌥P`)**:
   - Levanta tu servidor local (`vite`, `next dev`, etc.) y Gaolda detecta el puerto loopback automáticamente.
   - Alterna entre vista `Desktop` y `390px` (móvil), y despliega **DevTools CDP** solo cuando necesites ver consola, red, capturas o DOM Snapshot (0 MB de Chromium mientras no lo uses).

---

## 6. Flujo E — Trabajo 100% Offline / Air-Gapped

1. Activa **Modo Offline** desde la barra inferior, `⌘⇧P` o **Ajustes (`⌘,`)**.
2. Importa modelos `.gguf` desde disco o memoria USB en **Modelos (`⌘⌥M`)** (o vía `gaolda models import ruta.gguf --no-copy`).
3. Instala extensiones `.vsix` locales desde **Ajustes → MCP, Skills y Extensiones**.
4. Todo sigue operando en local (editor Theia, GGUF, FIM, `⌘⌥K`/`⌘⌥I`, Multi-Terminal PTY, Git Worktrees, Spec Graph y Preview `127.0.0.1`), mientras cualquier llamada externa (Hugging Face, Cloud APIs, MCPs remotos, CDP fuera de loopback y auto-updater) queda estrictamente bloqueada.

---

## 7. Solución Rápida de Problemas (FAQ)

- **macOS bloquea la app en la primera apertura (Gatekeeper):** ejecuta `xattr -cr "/Applications/Gaolda IDE.app"` o haz clic derecho → **Abrir**.
- **Un CLI no aparece en el Multi-Terminal Deck:** verifica que el binario esté en tu `$PATH` (`which agy`, `which opencode`, `which claude`) y pulsa **Actualizar** en el Deck, o agrega un archivo JSON en `~/.gaolda/harnesses/`.
- **Error `DIRTY_WORKING_TREE` al hacer Merge de un worktree:** haz `git commit` o `git stash` de tus cambios pendientes en la rama principal y vuelve a pulsar **Merge**.
- **Error `STALE_FILE_BASE` al aplicar un cambio de `⌘⌥K` / `⌘⌥I`:** modificaste o moviste el archivo mientras la IA generaba el diff; vuelve a generar la propuesta para trabajar sobre el archivo actual sin perder tus ediciones.
- **Cerrar completamente en macOS:** el botón rojo `×` solo oculta la ventana en el Dock para reabrir instantáneo; usa **`⌘Q`** (o clic derecho en el Dock → **Salir**) para apagar el daemon y liberar toda la RAM.
