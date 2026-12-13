# Bright Caro Paper-Matte — Andon Display Board Theme Reference

Canonical interactive full-system sample (32-slot 4×8 matrix):
- **File:** `docs/bright_caro_paper.html`
- **Local URL:** `http://localhost:8085/bright_caro_paper.html`

## 1. Visual Identity (Flat Paper-Matte — No 3D Gloss / Bevels / Neon)
- **Background (Caro Graph Paper):**
  - Base paper color: `#f6f4ee`
  - Minor grid (`28px × 28px`): `rgba(68, 64, 60, 0.065)`
  - Major grid (`140px × 140px`): `rgba(68, 64, 60, 0.11)`
  - Subtle matte paper fiber overlay: SVG `feTurbulence` at `opacity: 0.025`
- **Surfaces & Borders:**
  - Chassis / Cardstock surface: `#fcfbf8`
  - Plates / Tabs / Controls fill: `#f2efe7`
  - Hairline borders: `1.5px solid #d5d0c5` (strong: `#b9b2a4`)
  - Primary Ink: `#1c1917` · Muted Ink: `#57534e` · Soft Ink: `#78716c`
  - Contact shadow only (`0 1px 3px rgba(28, 25, 23, 0.05)`) — no heavy 3D drop shadows or inset specular highlights.

## 2. Continuous Matte Print-Ink SLA Color Gradient
Interpolated linearly for every percentage `0..100%`:
- `0%` → `rgb(198, 52, 52)` (Deep Matte Crimson)
- `65%` → `rgb(214, 72, 64)` (Matte Vermilion Red)
- `80%` → `rgb(224, 146, 44)` (Matte Amber Ochre)
- `85%` → `rgb(226, 184, 56)` (Matte Mustard Yellow)
- `90%` → `rgb(78, 168, 92)` (Matte Leaf Green)
- `100%` → `rgb(47, 158, 84)` (Matte Botanical Green)
- Card border: `76%` brightness of the interpolated RGB.
- Text foreground: `#1c1917` when luminance `> 154`, otherwise `#ffffff`.

## 3. Card Anatomy
1. **Top Row:** Short code / title (left) + on-time `%` pill (right).
2. **Middle:** Large monospace average value (`11m 56s`, `6m 11s`, `7.5m/o`).
3. **Bottom (Inside Card):** Recessed matte paper tray (`#faf9f5`) containing **4 separate colored squares** with **numbers only** (no text labels inside squares):
   - **Red Square (`over` — Finished > SLA):** bg `#fee2e2`, border `#f5a9a9`, top accent `#dc2626`, ink `#991b1b`
   - **Yellow Square (`warning` — In-Progress At Risk ≥ 70% of SLA):** bg `#fef3c7`, border `#f5c96b`, top accent `#d97706`, ink `#92400e`
   - **Green Square (`within` — Finished ≤ SLA):** bg `#dcfce7`, border `#86e5a8`, top accent `#16a34a`, ink `#14532d`
   - **Blue Square (`ongoing` — In-Progress Safe < 70% of SLA):** bg `#dbeafe`, border `#93c5fd`, top accent `#2563eb`, ink `#1e3a8a`

## 4. Severity-Scaled Wiggle Effect (`< 80%`)
For any red card (`pct < 80`), compute `sev = clamp((80 - pct) / 60, 0, 1)`:
- Duration (`--wig-dur`): `2.30s` down to `0.42s` (`2.3 - sev * 1.88`)
- Rotation (`--wig-deg`): `0.70deg` up to `2.60deg` (`0.7 + sev * 1.9`)
- Shift (`--wig-x`): `0.50px` up to `2.20px` (`0.5 + sev * 1.7`)
- Hover pauses animation (`animation-play-state: paused`) so cards stay steady to inspect or click.

## 5. Responsive Scaling Guide (4 Cards Now → Full 4×8 Matrix Later)
- **Current Live Site (3–4 cards):** Single clean 4-column desktop grid (`2×2` on tablet/phone, `1` column on ultra-narrow screens) inside the Bright Caro Paper-Matte chassis.
- **Future Expansion (up to 32 KPIs):** Switch to the semantic `.dept-group` + `.dept-cards` matrix from `docs/bright_caro_paper.html` (`display: contents` on desktop for the 4×8 wall-board; stacked department headers with 4-col tablet / 2-col phone grids on mobile so rows and columns never scramble).
