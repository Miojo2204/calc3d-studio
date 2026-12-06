"""
Gera o protótipo 100% portátil e pronto para GitHub Pages (com Contas + GitHub Cloud Sync).

Saídas geradas:
  1. dist/index.html                      (bundle completo para hospedagem estática)
  2. docs/index.html                      (pronto para GitHub Pages)
  3. calc3d-prototipo-compartilhavel.html (arquivo único para enviar direto)
  4. calc3d-prototipo-web.zip             (ZIP pronto para arrastar no Netlify Drop)
"""

import json
import zipfile
from pathlib import Path

BASE = Path(__file__).resolve().parent
PUBLIC = BASE / "public"
DATA_FILE = BASE / "data" / "params.json"
DIST = BASE / "dist"
DOCS = BASE / "docs"


def build():
    html = (PUBLIC / "index.html").read_text(encoding="utf-8")
    css = (PUBLIC / "styles.css").read_text(encoding="utf-8")
    js = (PUBLIC / "app.js").read_text(encoding="utf-8")
    params_data = json.loads(DATA_FILE.read_text(encoding="utf-8"))

    # Embute os parâmetros reais de data/params.json como fallback inicial offline
    params_json = json.dumps(params_data, ensure_ascii=False)
    prototype_patch = f"\nconst EMBEDDED_PARAMS = {params_json};\n"

    patched_js = prototype_patch + js
    patched_js = patched_js.replace(
        "return raw ? mergeState(JSON.parse(raw)) : structuredClone(FALLBACK_STATE);",
        "return raw ? mergeState(JSON.parse(raw)) : mergeState(EMBEDDED_PARAMS);"
    )
    # Desativa registro de SW quando aberto via file://
    patched_js = patched_js.replace(
        "if ('serviceWorker' in navigator) {",
        "if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {"
    )

    bundled_html = html.replace(
        '<link rel="stylesheet" href="/styles.css" />',
        f"<style>\n{css}\n</style>"
    )
    bundled_html = bundled_html.replace(
        '<script src="/app.js"></script>',
        f"<script>\n{patched_js}\n</script>"
    )
    bundled_html = bundled_html.replace('<link rel="manifest" href="/manifest.json" />\n  ', '')
    bundled_html = bundled_html.replace('<link rel="icon" type="image/svg+xml" href="/icon.svg" />\n  ', '')

    DIST.mkdir(parents=True, exist_ok=True)
    DOCS.mkdir(parents=True, exist_ok=True)

    dist_index = DIST / "index.html"
    dist_index.write_text(bundled_html, encoding="utf-8")

    docs_index = DOCS / "index.html"
    docs_index.write_text(bundled_html, encoding="utf-8")
    (DOCS / "icon.svg").write_bytes((PUBLIC / "icon.svg").read_bytes())
    (DOCS / "manifest.json").write_bytes((PUBLIC / "manifest.json").read_bytes())

    single_file = BASE / "calc3d-prototipo-compartilhavel.html"
    single_file.write_text(bundled_html, encoding="utf-8")

    zip_path = BASE / "calc3d-prototipo-web.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(dist_index, "index.html")
        zf.write(PUBLIC / "icon.svg", "icon.svg")
        zf.write(PUBLIC / "manifest.json", "manifest.json")

    print(f"OK! Gerados:")
    print(f"  - {dist_index} ({dist_index.stat().st_size:,} bytes)")
    print(f"  - {docs_index} ({docs_index.stat().st_size:,} bytes)")
    print(f"  - {single_file} ({single_file.stat().st_size:,} bytes)")
    print(f"  - {zip_path} ({zip_path.stat().st_size:,} bytes)")


if __name__ == "__main__":
    build()
