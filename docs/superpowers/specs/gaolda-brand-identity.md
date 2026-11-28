# Gaolda IDE — Manual Oficial de Identidad Visual (v3.0 Final · *Cámara Abierta*)

> **Marca aprobada:** **H · *Cámara Abierta*** + **Paleta 3 · *Esmeralda → Teal Oceánico***  
> **Principio:** **0% arte generado por IA · 100% construcción vectorial reproducible + degradado direccional perceptual a `135°`**, conservando versión **1-bit negro/blanco puro** para impresión y tray.

---

## 1. Láminas Oficiales del Brand Book (5 Láminas)

````carousel
![Lámina 01 — Construcción Matemática 24×24u de Cámara Abierta](./brand-sheet-01-construction.png)
<!-- slide -->
![Lámina 02 — Degradado Oficial, Prueba 1-Bit y Escalabilidad hasta 16px](./brand-sheet-02-responsive-mono.png)
<!-- slide -->
![Lámina 03 — Ingeniería Tipográfica de "Gaolda IDE" (Antes vs. Después) y Lockups Maestros](./brand-sheet-03-typography.png)
<!-- slide -->
![Lámina 04 — Paleta Esmeralda → Teal (sRGB / CMYK), WCAG 2.1 y Prohibiciones](./brand-sheet-04-colors-misuses.png)
<!-- slide -->
![Lámina 05 — Banner Editorial Suizo 16:9 (GitHub README & Stand Feria de Sistemas)](./brand-sheet-05-banner.png)
````

---

## 2. Archivos Maestros de Producción (10 SVGs — Fuente Única de Verdad)

| Activo | Archivo Maestro | Especificación / Uso |
|---|---|---|
| **App Icon Color** | [gaolda-icon-color.svg](gaolda-icon-color.svg) | Squircle Obsidian Teal `512×512` (fuente para `.icns`, `.ico` y `.png` Linux) |
| **App Icon Mono** | [gaolda-icon-mono.svg](gaolda-icon-mono.svg) | Squircle monocromo plano |
| **Isotipo Color (Dark)** | [gaolda-mark-color.svg](gaolda-mark-color.svg) | `viewBox="0 0 24 24"`, degradado `135°` Esmeralda → Teal + núcleo Cian |
| **Isotipo Color (Light)** | [gaolda-mark-light.svg](gaolda-mark-light.svg) | Paradas oscurecidas (`#059669 → #115E59` + `#0284C7 → #0369A1`, WCAG AA) |
| **Isotipo 1-Bit Mono** | [gaolda-mark-mono.svg](gaolda-mark-mono.svg) | `fill="currentColor"` — impresión B/N, sellos, macOS menu bar y tray |
| **Micro-Mark 16px** | [gaolda-favicon-16.svg](gaolda-favicon-16.svg) | Rejilla entera `16×16` (muro `2px`, núcleo `4×4px` en `(6,6)`) |
| **Lockup Horizontal Dark** | [gaolda-lockup-dark.svg](gaolda-lockup-dark.svg) | Lockup principal sobre `#091212` (wordmark trazado en `<path>` outlines) |
| **Lockup Horizontal Light** | [gaolda-lockup-light.svg](gaolda-lockup-light.svg) | Lockup principal sobre fondo blanco/claro |
| **Lockup Vertical Stacked** | [gaolda-lockup-stacked.svg](gaolda-lockup-stacked.svg) | Composición cuadrada `420×420` (avatares, stickers, perfiles) |
| **Banner Editorial 16:9** | [gaolda-banner-official.svg](gaolda-banner-official.svg) | Master `1440×810` Papel + Deep Obsidian Teal para GitHub y Feria de Sistemas |

---

## 3. Reglas de Construcción y Design Tokens CSS

- **Geometría (`24×24u`):** Squircle exterior `17.6u × 17.6u` (`Ro = 5.0u`) menos interior `11.2u × 11.2u` (`Ri = 1.8u`) → muro constante de **`3.2u`**; apertura superior-derecha en `X = 14.2u`, `Y = 9.8u`; núcleo central `5.0u × 5.0u` (`r = 1.35u`) en `(12, 12)` con `3.1u` de aire uniforme.
- **Tipografía:** `Plus Jakarta Sans Bold 700` (`Gaolda`, `l` nivelada de `757u → 745u`, kerning óptico `−26 / −22 / −8 / −8 / −18`) + `Plus Jakarta Sans Medium 500` (`IDE`, escala `0.86×`, tracking `+48u`), todo bloqueado en `<path>` outlines.
- **Generador determinista:** [build_gaolda_brand.py](build_gaolda_brand.py).

```css
:root[data-theme="gaolda-dark"] {
  --gaolda-bg-canvas: #091212;
  --gaolda-bg-surface: #0f1a1a;
  --gaolda-bg-elevated: #152524;
  --gaolda-border-subtle: rgba(248, 250, 252, 0.09);
  --gaolda-text-primary: #f8fafc;
  --gaolda-text-secondary: #94a3b8;
  --gaolda-emerald: #10b981;
  --gaolda-mint: #6ee7b7;
  --gaolda-teal: #0f766e;
  --gaolda-cyan: #06b6d4;
  --gaolda-grad-portal: linear-gradient(135deg, #6ee7b7 0%, #10b981 50%, #0f766e 100%);
  --gaolda-grad-core: linear-gradient(135deg, #7dd3fc 0%, #06b6d4 55%, #0369a1 100%);
  --gaolda-font-ui: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --gaolda-font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
}

:root[data-theme="gaolda-light"] {
  --gaolda-bg-canvas: #f4f3ef;
  --gaolda-bg-surface: #ffffff;
  --gaolda-bg-elevated: #eae8e1;
  --gaolda-border-subtle: rgba(14, 17, 17, 0.11);
  --gaolda-text-primary: #0e1111;
  --gaolda-text-secondary: #475569;
  --gaolda-emerald: #059669;
  --gaolda-teal: #0f766e;
  --gaolda-cyan: #0369a1;
  --gaolda-grad-portal: linear-gradient(135deg, #059669 0%, #0f766e 60%, #115e59 100%);
  --gaolda-grad-core: linear-gradient(135deg, #0284c7 0%, #0369a1 100%);
}
```
