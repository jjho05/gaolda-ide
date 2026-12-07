# Contribuir a Gaolda IDE

Gracias por tu interés en contribuir a **Gaolda IDE**. Este proyecto busca ser un entorno agéntico local-first, ultrarrápido y transparente — cada contribución debe respetar sus principios de privacidad, rendimiento en equipos de 8 GB de RAM y arquitectura desacoplada.

---

## Principios innegociables

1. **0% telemetría**: No agregues SDKs de analítica, tracking ni llamadas de red silenciosas. `pnpm audit:telemetry` debe pasar con `0` violaciones.
2. **Higiene de licencias**: Todas las dependencias deben usar licencias permisivas o weak-copyleft (`MIT`, `Apache-2.0`, `BSD`, `ISC`, `EPL-2.0`). Verifica siempre con `pnpm audit:licenses`.
3. **Arquitectura de 3 anillos**:
   - **Anillo 3** (`apps/desktop`, `packages/app-ui`, `packages/theia-ide`, `packages/cli`): superficies de usuario; **nunca** leen ni escriben directo en SQLite ni en `~/.gaolda`.
   - **Anillo 2** (`packages/contracts`): esquemas Zod y contratos JSON-RPC 2.0 / WebSocket.
   - **Anillo 1** (`packages/daemon`, `packages/model-hub`, `packages/orchestrator`, `packages/cursor-layer`, `packages/agent-harness`): lógica local, seguridad, persistencia y subprocesos.
4. **Offline-First *fail-closed***: Cualquier capacidad que haga peticiones de red debe respetar `offlineMode` y fallar cerrada cuando esté activado.
5. **Seguridad por diseño**: Valida entradas en fronteras con Zod, evita concatenación en SQL/comandos de shell, protege contra path traversal y SSRF, y nunca expongas secretos en logs o RPCs.

---

## Guías operativas recomendadas

- **Mapa de código ("dónde tocar qué") y recetas paso a paso**: [`docs/guides/developer-workflow-and-codebase-map.md`](docs/guides/developer-workflow-and-codebase-map.md)
- **Manual Maestro de QA y Release Sign-Off**: [`docs/qa/qa-master-playbook.md`](docs/qa/qa-master-playbook.md)
- **Flujos de usuario y harnesses personalizados**: [`docs/guides/user-workflows-guide.md`](docs/guides/user-workflows-guide.md)

---

## Preparación del entorno local

### Requisitos
- **Node.js 22+ / 24 LTS**
- **pnpm 10+** (`corepack enable`)
- **Rust (`rustup` / `cargo`)** si modificas `apps/desktop/src-tauri`
- En **Linux** (para compilar/probar Tauri v2): `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`

### Arranque rápido

```bash
git clone https://github.com/jjho05/gaolda-ide.git
cd gaolda-ide
pnpm install
pnpm build
```

Para desarrollo interactivo de la app de escritorio:

```bash
pnpm --filter @gaolda/desktop exec tauri dev
```

---

## Verificación obligatoria antes de abrir un PR

Ejecuta localmente la misma matriz que corre CI:

```bash
# 1. Gobernanza (telemetría y licencias)
pnpm audit:telemetry
pnpm audit:licenses

# 2. Formato, lint y tipado estricto
pnpm lint
pnpm typecheck

# 3. Build completo del monorepo
pnpm build

# 4. Suites de pruebas TS/JS, Chaos QA y estrés 8 GB
pnpm test
pnpm run qa:chaos
pnpm run stress:8gb

# 5. Pruebas de Rust / Tauri (si tocaste apps/desktop o quieres verificación total)
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

Para formatear automáticamente con Biome:

```bash
pnpm format
```

---

## Flujo de Pull Requests

1. Crea una rama descriptiva desde `main`:
   - `feat/<tema>`, `fix/<tema>`, `docs/<tema>`, `refactor/<tema>`, `chore/<tema>`
2. Usa **Conventional Commits** claros (`feat(orchestrator): ...`, `fix(daemon): ...`).
3. Mantén los PRs enfocados y acompaña cualquier bugfix o feature nueva con pruebas unitarias o escenarios en `scripts/chaos-qa-suite.mjs`.
4. Si modificas un contrato RPC en `packages/contracts`, actualiza handler, cliente, pruebas y documentación en el mismo PR.
5. Completa la plantilla de Pull Request describiendo el **qué**, el **por qué** y la evidencia de pruebas ejecutadas.

---

## Licencia de las contribuciones

Al enviar una contribución a Gaolda IDE, aceptas licenciarla bajo la doble licencia del proyecto (**MIT** o **Apache-2.0**).
