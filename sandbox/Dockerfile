FROM python:3.12-slim

ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple
ARG HF_ENDPOINT=https://hf-mirror.com

# Install lightweight Chinese CJK font so Matplotlib/PDF charts render crisp Chinese labels with zero tofu boxes
RUN apt-get update && apt-get install -y --no-install-recommends fonts-wqy-zenhei fontconfig && \
    fc-cache -fv && rm -rf /var/lib/apt/lists/*

# Non-root sandbox user for isolated office, DuckDB data analysis & Semble semantic code search execution
RUN useradd -m -s /bin/bash sandbox && \
    mkdir -p /workspace/uploads /workspace/outputs /workspace/knowledge /opt/semble-hf /home/sandbox/.config/matplotlib && \
    printf "font.sans-serif: WenQuanYi Zen Hei, DejaVu Sans\naxes.unicode_minus: False\n" > /home/sandbox/.config/matplotlib/matplotlibrc && \
    chown -R sandbox:sandbox /workspace /opt/semble-hf /home/sandbox/.config

RUN pip install --no-cache-dir --default-timeout=120 -i "${PIP_INDEX_URL}" \
    duckdb \
    pandas \
    openpyxl \
    python-docx \
    python-pptx \
    matplotlib \
    markitdown \
    semble

# Pre-bake Semble dense + sparse Model2Vec weights at build time so runtime runs 100% offline (--network=none)
ENV HF_HOME=/opt/semble-hf
RUN HF_ENDPOINT="${HF_ENDPOINT}" python3 -c "import tempfile, pathlib, duckdb, pandas as pd; \
assert duckdb.sql('SELECT 42 AS answer').fetchall()[0][0] == 42; \
con = duckdb.connect(':memory:'); con.register('dataset', pd.DataFrame({'a':[1,2]})); assert int(con.execute('SELECT SUM(a) FROM dataset').fetchdf().iloc[0,0]) == 3; \
from semble.index import SembleIndex; \
d = tempfile.mkdtemp(prefix='semble_warm_'); \
(pathlib.Path(d) / 'demo.py').write_text('def verify_policy(user_id: str) -> bool:\n    return bool(user_id)\n', encoding='utf-8'); \
idx = SembleIndex.from_path(d, show_progress_bar=False); \
hits = idx.search('verify policy', top_k=1); \
assert len(hits) >= 1, 'Semble warmup returned 0 hits'; \
print('DuckDB + Semble offline weights pre-baked successfully:', hits[0].chunk.file_path)" && \
    chown -R sandbox:sandbox /opt/semble-hf

# Lock HuggingFace to strict offline mode at runtime & cache per-session repo indexes inside /workspace/.semble-cache
ENV HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    XDG_CACHE_HOME=/workspace/.semble-cache \
    SEMBLE_INDEX_WORKERS=2

USER sandbox
WORKDIR /workspace
CMD ["sleep", "infinity"]
