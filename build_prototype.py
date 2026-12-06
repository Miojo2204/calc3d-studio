"""
Gera o protótipo 100% portátil e pronto para publicação estática (Netlify Drop, Vercel,
GitHub Pages, Tiiny.host ou envio direto por WhatsApp/Drive).

Saídas geradas:
  1. dist/index.html                     (bundle completo para hospedagem estática)
  2. calc3d-prototipo-compartilhavel.html (arquivo único para enviar direto)
  3. calc3d-prototipo-web.zip            (ZIP pronto para arrastar no Netlify Drop)
"""

import json
import re
import zipfile
from pathlib import Path

BASE = Path(__file__).resolve().parent
PUBLIC = BASE / "public"
DATA_FILE = BASE / "data" / "params.json"
DIST = BASE / "dist"


def build():
    html = (PUBLIC / "index.html").read_text(encoding="utf-8")
    css = (PUBLIC / "styles.css").read_text(encoding="utf-8")
    js = (PUBLIC / "app.js").read_text(encoding="utf-8")
    params_data = json.loads(DATA_FILE.read_text(encoding="utf-8"))

    # Embute os parâmetros reais de data/params.json como estado inicial do protótipo
    params_json = json.dumps(params_data, ensure_ascii=False)
    prototype_patch = f"""
// --- MODO PROTÓTIPO PORTÁTIL (SEM DEPENDÊNCIA DE SERVIDOR) ---
const IS_STATIC_PROTOTYPE = true;
const EMBEDDED_PARAMS = {params_json};
"""

    # Ajusta app.js para funcionar 100% no navegador (localStorage) sem tentar /api/state
    patched_js = prototype_patch + js
    patched_js = patched_js.replace(
        "return raw ? mergeState(JSON.parse(raw)) : structuredClone(FALLBACK_STATE);",
        "return raw ? mergeState(JSON.parse(raw)) : mergeState(EMBEDDED_PARAMS);"
    )
    patched_js = re.sub(
        r"async function fetchStateFromServer\(silent = false\) \{[\s\S]*?\n\}",
        """async function fetchStateFromServer(silent = false) {
  setSyncStatus('online', 'Protótipo Web');
  if (!silent) showToast('Protótipo funcionando 100% no navegador (dados salvos localmente).');
  return true;
}""",
        patched_js,
        count=1,
    )
    patched_js = re.sub(
        r"function saveState\(\) \{[\s\S]*?\n\}",
        """function saveState() {
  localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(state));
  refreshRawParamsEditor();
  setSyncStatus('online', 'Salvo no navegador');
}""",
        patched_js,
        count=1,
    )
    # Desativa registro de SW quando aberto via file://
    patched_js = patched_js.replace(
        "if ('serviceWorker' in navigator) {",
        "if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {"
    )

    # Inline CSS e JS no HTML
    bundled_html = html.replace(
        '<link rel="stylesheet" href="/styles.css" />',
        f"<style>\n{css}\n</style>"
    )
    bundled_html = bundled_html.replace(
        '<script src="/app.js"></script>',
        f"<script>\n{patched_js}\n</script>"
    )
    # Remove referências absolutas quebradas quando aberto via file://
    bundled_html = bundled_html.replace('<link rel="manifest" href="/manifest.json" />\n  ', '')
    bundled_html = bundled_html.replace('<link rel="icon" type="image/svg+xml" href="/icon.svg" />\n  ', '')

    DIST.mkdir(parents=True, exist_ok=True)
    dist_index = DIST / "index.html"
    dist_index.write_text(bundled_html, encoding="utf-8")

    # Cópia de arquivo único na raiz para envio direto
    single_file = BASE / "calc3d-prototipo-compartilhavel.html"
    single_file.write_text(bundled_html, encoding="utf-8")

    # Cria ZIP pronto para arrastar no Netlify Drop / Tiiny.host
    zip_path = BASE / "calc3d-prototipo-web.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(dist_index, "index.html")
        zf.write(PUBLIC / "icon.svg", "icon.svg")
        zf.write(PUBLIC / "manifest.json", "manifest.json")

    print(f"OK! Gerados:")
    print(f"  - {dist_index} ({dist_index.stat().st_size:,} bytes)")
    print(f"  - {single_file} ({single_file.stat().st_size:,} bytes)")
    print(f"  - {zip_path} ({zip_path.stat().st_size:,} bytes)")


if __name__ == "__main__":
    build()
