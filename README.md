# Jira Operations Andon Board

Real-time **Bright Caro Paper-Matte** Operations Andon Board for live SLA monitoring on PC, TV wallboards, and mobile phones.

- **Live Website (GitHub Pages):** https://lanhoang0802-boop.github.io/jira-andon-board/
- **32-Slot Theme Sample:** https://lanhoang0802-boop.github.io/jira-andon-board/bright_caro_paper.html
- **Theme Spec:** [THEME_BRIGHT_CARO_PAPER.md](THEME_BRIGHT_CARO_PAPER.md)
- **Apps Script Setup:** [gas/SETUP.md](gas/SETUP.md)

## Architecture
- `docs/` — Static frontend served by GitHub Pages (zero secrets stored here).
- `gas/Code.gs` — Google Apps Script Web App + 1-minute auto-sync trigger syncing Jira Assignments & `IN-*` subtasks into Google Sheets using private Script Properties.
