# Política de Seguridad

La seguridad y la privacidad local-first son pilares fundamentales de **Gaolda IDE**. Agradecemos enormemente el reporte responsable de vulnerabilidades.

---

## Reportar una vulnerabilidad

**Por favor, no abras un Issue público para reportar vulnerabilidades de seguridad.**

Usa cualquiera de estos canales privados:

1. **GitHub Security Advisories (recomendado)**: Ve a la pestaña **Security → Advisories → Report a vulnerability** en `jjho05/gaolda-ide`.
2. Si necesitas coordinar evidencia adicional, indícalo en el mismo borrador del advisory.

### Qué incluir en tu reporte
- Descripción clara del vector y su impacto potencial.
- Pasos mínimos reproducibles (o prueba de concepto).
- Versión / commit SHA afectado, sistema operativo y arquitectura.
- Si conoces una mitigación o fix sugerido, también es bienvenido.

### Compromiso de respuesta
- Acuse de recibo en un plazo objetivo de **72 horas**.
- Evaluación y plan de mitigación priorizado según severidad (especialmente fallos de RCE, escape de loopback, fuga de credenciales o bypass de Trust Grant / Modo Offline).
- Crédito en las notas de la release una vez publicado el parche (si así lo deseas).

---

## Modelo de amenazas y controles actuales

Gaolda IDE diseña y prueba continuamente los siguientes límites de seguridad:

| Frontera | Protección implementada |
|---|---|
| **Daemon local (`gaolda-daemon`)** | Escucha únicamente en `127.0.0.1` en puerto efímero; valida host loopback (`validate_loopback_host`), exige Bearer token de 256 bits (`0600` en `~/.gaolda/run/daemon.json`), valida `Origin` (incluidos `tauri.localhost`) y usa `LoopbackAuthBridge` con `embedSecret` por sesión. |
| **Credenciales Cloud** | Almacenadas en el **Keychain nativo del SO** (`keychain-store.ts`), nunca expuestas por RPC ni logs; los CLIs externos reciben solo variables explícitamente permitidas en `envAllowlist`. |
| **Modo Offline (*fail-closed*)** | Bloquea descargas externas, llamadas Cloud, MCPs remotos, navegación CDP fuera de loopback, auto-actualizaciones y purga llaves cloud de subprocesos CLI. |
| **Confianza de repositorios** | `Repository Trust Grant` bloquea ejecución de MCPs de proyecto, overrides `.gaolda/harnesses/*.json` e inyección de skills locales hasta aprobación explícita del usuario. |
| **Filesystem, Git y Red (`@url`)** | Rechazo de path traversal, bloqueo Anti-SSRF (IP/DNS/redirecciones hacia `169.254.169.254`, RFC1918, `::1`, `fc00::/7`, `metadata.google.internal`), detección `STALE_FILE_BASE`, snapshots automáticos en `.gaolda/rollback/` y rollback automático de merges Git conflictivos. |
| **Cero Telemetría** | Verificado automáticamente en CI mediante `pnpm audit:telemetry`. |

---

## Versiones soportadas

Durante la fase `0.x`, los parches de seguridad se aplican directamente sobre `main` y la última release publicada.
