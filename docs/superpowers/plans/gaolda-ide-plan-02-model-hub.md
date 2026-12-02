# Gaolda IDE — Plan 02: Local Model Hub, Hybrid Router y UI Adaptativa (Hito 2)

> **Estado:** ✅ **Completado y fusionado en `main`.**  
> **Especificación:** [`gaolda-ide-architecture-design.md`](../specs/gaolda-ide-architecture-design.md) (§4.1, §4.3, §4.4, §5, §6)

**Objetivo:** Construir el **Local Model Hub** productivo de Gaolda IDE (`llama-server` bajo demanda + búsqueda GGUF en Hugging Face + descargas verificadas por SHA-256 + importación offline desde USB + semáforo de ajuste de RAM), el **Hybrid Model Router** (autodetección local y LAN de Ollama / LM Studio + bóveda de API keys en el Keychain del SO + controles de Prompt/KV Cache y presupuesto de tokens sincronizados al runtime de agentes), subcomandos CLI `gaolda models` / `gaolda providers` y escalado adaptativo por monitor en Tauri v2 y `@gaolda/app-ui`.

**Arquitectura:** El Anillo 1 incorpora el paquete dedicado `@gaolda/model-hub` (TypeScript estricto con I/O inyectable, solo dependencias permisivas y cero telemetría) orquestado por `@gaolda/daemon` sobre contratos congelados del Anillo 2 (`@gaolda/contracts`). `llama-server` corre de forma perezosa en `127.0.0.1:<puertoEfímero>` con cola FIFO de 1 slot en perfil Eco y descarga automática tras inactividad; las llaves Cloud viven exclusivamente en el Keychain del SO (`macOS Keychain`, `Linux Secret Service`, `Windows DPAPI`) y nunca tocan SQLite ni archivos YAML.

**Stack técnico:** TypeScript 5.8 (`strict: true`), Node.js 24+, pnpm 10 + Turborepo, Zod 3, `better-sqlite3` (WAL), Vitest, Rust + Tauri v2 (`tauri::Monitor`), React 19 + CSS `@container` / `clamp()` / Grid, Biome.

---

## Restricciones Globales

- **Calidad y compilación multi-SO:** `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test`, `pnpm audit:telemetry`, `pnpm audit:licenses` y `cargo test` deben pasar con 0 errores.
- **Higiene de licencias y cero telemetría:** Solo dependencias MIT / Apache-2.0 / EPL-2.0 y escucha estricta en `127.0.0.1`.
- **Aislamiento de secretos:** Las llaves API Cloud se guardan en el Keychain del SO (jamás en texto plano en SQLite, `settings.json` ni parches YAML, y jamás devueltas en respuestas JSON-RPC — solo `hasApiKey: boolean` + sufijo enmascarado).
- **Resiliencia 100% offline (Modo Feria):** Con `offlineMode === true`, búsqueda en Hugging Face, descargas remotas y enrutamiento Cloud fallan cerrados (*fail-closed*) antes de abrir sockets, mientras la importación USB de `.gguf` / `llama-server`, la inferencia local y Ollama/LM Studio en loopback continúan operando sin Wi-Fi.
- **Tamaño adaptativo sin resoluciones hardcodeadas:** La ventana inicial de Tauri escala proporcionalmente al área de trabajo del monitor principal (~88% ancho × ~86% alto, centrada y acotada a mínimos `720×520`), y la UI usa CSS fluido (`clamp()`, `minmax()`, `@container`).
- **Fórmula exacta de ajuste de RAM (Spec §4.4):** $\text{RAM}_{\text{est}} = \lceil \text{sizeBytes} \times 1.15 + \text{kvCacheBytes}(\text{ctxTokens}) \rceil$; **Verde** $\le 55\%$ RAM libre, **Amarillo** $55\text{–}75\%$ (sugiere `ctx ≤ 8192`), **Rojo** $> 75\%$ (bloquea carga salvo `confirmOversize: true`).

---

## Foco de Revisión (Modos de Fallo Fijados con Tests)

1. **Descargas o importaciones USB corruptas/manipuladas:** Una descarga truncada, SHA-256 inválido o archivo sin cabecera mágica `"GGUF"` debe abortar, eliminar el archivo temporal `.part` y nunca registrarse en SQLite ni sobreescribir un modelo sano.
2. **Aplicación estricta del Modo Offline en todos los puntos de entrada:** Con `offlineMode: true`, `models.searchHf`, `models.download`, `models.installRuntime` y `providers.test` remoto deben rechazar sin abrir red, mientras `models.importLocal`, `models.importRuntime` y `models.load` funcionan offline.
3. **Protección OOM en 8 GB Eco y carreras concurrentes de carga:** Dos `models.load` simultáneos deben serializarse (single-flight), las cargas en semáforo Rojo sin confirmación se rechazan, el perfil Eco mantiene a lo sumo 1 `llama-server` activo y descarga el modelo tras el timeout de inactividad.
4. **Cero fugas de secretos del Keychain:** Guardar una llave API nunca escribe el secreto crudo en `gaolda.db`, YAML ni respuestas RPC; entornos sin `secret-tool` fallan de forma controlada o usan fallback aislado `0600` solo en pruebas.
5. **Fidelidad responsiva en pantallas pequeñas y ultrawide:** Desde `1024×640` / `1280×720` hasta `1920×1080`+ y `3840×2160@2x`, cero recorte horizontal y ventana inicial siempre centrada dentro del área visible del monitor.

---

## Mapa de Estructura de Archivos (Hito 2)

```text
packages/contracts/
  src/models.ts                      # Esquemas Zod: RAM fit, modelos locales, runtime, descargas, discovery, Cloud, router
  src/rpc.ts                         # Métodos models.*, providers.*, router.*

packages/model-hub/                  # Paquete @gaolda/model-hub
  src/ram-budget.ts                  # Estimador 1.15x + KV cache y semáforo Verde/Amarillo/Rojo
  src/catalog.ts                     # Catálogo GGUF curado (6 modelos 1.5B–32B) + cliente Hugging Face GGUF
  src/downloader.ts                  # Descargador HTTP por streaming con SHA-256, AbortController y eventos de progreso
  src/usb-importer.ts                # Importador offline GGUF (magic bytes + SHA-256) y binario llama-server
  src/llama-server-controller.ts     # Ciclo de vida single-flight, bind 127.0.0.1, /health, tok/s y auto-unload
  src/provider-discovery.ts          # Sondeo no bloqueante de Ollama (:11434) y LM Studio (:1234) local + LAN
  src/keychain-store.ts              # Adaptador Keychain multi-SO (macOS security, Linux secret-tool, Windows DPAPI)
  src/hybrid-router.ts               # Router por rol (chat/agent/fim), guardia offline, Prompt Cache y presupuesto de tokens

packages/agent-harness/
  src/gaolda-dsh-patch.ts            # Declaración dinámica de rutas locales/cloud con apiKeyEnv (cero secretos en YAML)
  src/lazy-agent-host-controller.ts  # Inyección limpia de entorno para proveedores

packages/daemon/
  src/db.ts                          # Migración 002_model_hub (local_models, provider_configs)
  src/model-store.ts                 # Persistencia SQLite del Model Hub y configuración del router
  src/model-hub-handlers.ts          # Handlers RPC/WS y limpieza de llama-server al apagar

packages/cli/
  src/commands.ts                    # `gaolda models ...` y `gaolda providers ...`

apps/desktop/src-tauri/
  src/commands.rs & src/lib.rs       # Escalado adaptativo de ventana por monitor + diálogo nativo `pick_file_dialog`

packages/app-ui/
  src/components/ModelHubView.tsx    # UI completa: Locales GGUF, Descubrir/HF, Ollama/LM Studio, Cloud & Caché
  src/styles/gaolda-tokens.css       # Tokens CSS fluidos (clamp, minmax, @container)
```

---

## Tareas (Completadas)

### Tarea 1: Contratos Model Hub en Anillo 2 y Migración SQLite (`002_model_hub`)
- [x] Implementar `packages/contracts/src/models.ts` (rechazando estrictamente campos crudos `apiKey` en esquemas de salida) y extender `rpc.ts` e `index.ts`.
- [x] Agregar migración `002_model_hub` en `packages/daemon/src/db.ts` y crear `packages/daemon/src/model-store.ts`.
- [x] Validar con pruebas unitarias en `contracts.test.ts` y `db.test.ts`.

### Tarea 2: `@gaolda/model-hub` — Estimador de RAM, Catálogo Curado, Búsqueda HF, Descargador SHA-256 e Importador USB
- [x] Implementar `ram-budget.ts`, `catalog.ts`, `downloader.ts` y `usb-importer.ts` cubriendo Focos de Revisión #1 y #2.
- [x] Validar con `ram-and-catalog.test.ts` y `download-and-import.test.ts`.

### Tarea 3: `LlamaServerController` (Single-Flight Bajo Demanda + Cola Eco + Auto-Unload)
- [x] Implementar `llama-server-controller.ts` con bind `127.0.0.1`, `-ngl` por backend GPU, sondeo `/health`, bloqueo de cargas Rojas sin confirmación y descarga automática por inactividad (Foco de Revisión #3).
- [x] Validar con `llama-server.test.ts`.

### Tarea 4: Descubrimiento Ollama/LM Studio, Bóveda Keychain del SO, Hybrid Router y Sincronización de Rutas
- [x] Implementar `provider-discovery.ts`, `keychain-store.ts`, `hybrid-router.ts` y sincronizar `apiKeyEnv` sin secretos en YAML en `@gaolda/agent-harness` (Foco de Revisión #4).
- [x] Validar con `providers-and-router.test.ts` y `agent-harness.test.ts`.

### Tarea 5: Integración RPC/WS en Daemon y Comandos CLI `gaolda models` / `gaolda providers`
- [x] Cablear handlers autenticados `models.*`, `providers.*`, `router.*` + eventos WS `models.downloadProgress` / `models.status` en `packages/daemon`.
- [x] Implementar todos los subcomandos CLI en `packages/cli` y validar con `model-hub-rpc.test.ts` y `cli.test.ts`.

### Tarea 6: Ventana Adaptativa por Monitor (Tauri v2), CSS Fluido y UI de Model Hub (`@gaolda/app-ui`)
- [x] Implementar `compute_adaptive_window_size` y `compute_adaptive_window_geometry` en Rust (`commands.rs` / `lib.rs`) con pruebas unitarias `cargo test`.
- [x] Construir `ModelHubView.tsx` con semáforos de RAM, progreso de descarga + cancelación, importación USB, Ollama/LM Studio y bóveda Cloud sin eco de llaves, verificado con CSS fluido en múltiples viewports (Foco de Revisión #5).
