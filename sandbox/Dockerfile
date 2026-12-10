FROM python:3.12-slim

ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple
ARG HF_ENDPOINT=https://hf-mirror.com

# Non-root sandbox user for isolated office, data & Semble semantic code search execution
RUN useradd -m -s /bin/bash sandbox && \
    mkdir -p /workspace/uploads /workspace/outputs /workspace/knowledge /opt/semble-hf && \
    chown -R sandbox:sandbox /workspace /opt/semble-hf

RUN pip install --no-cache-dir --default-timeout=120 -i "${PIP_INDEX_URL}" \
    pandas \
    openpyxl \
    python-docx \
    python-pptx \
    matplotlib \
    markitdown \
    semble

# Pre-bake Semble dense + sparse Model2Vec weights at build time so runtime runs 100% offline (--network=none)
ENV HF_HOME=/opt/semble-hf
RUN HF_ENDPOINT="${HF_ENDPOINT}" python3 -c "import tempfile, pathlib; \
from semble.index import SembleIndex; \
d = tempfile.mkdtemp(prefix='semble_warm_'); \
(pathlib.Path(d) / 'demo.py').write_text('def verify_policy(user_id: str) -> bool:\n    return bool(user_id)\n', encoding='utf-8'); \
idx = SembleIndex.from_path(d, show_progress_bar=False); \
hits = idx.search('verify policy', top_k=1); \
assert len(hits) >= 1, 'Semble warmup returned 0 hits'; \
print('Semble offline weights pre-baked successfully:', hits[0].chunk.file_path)" && \
    chown -R sandbox:sandbox /opt/semble-hf

# Lock HuggingFace to strict offline mode at runtime & cache per-session repo indexes inside /workspace/.semble-cache
ENV HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    XDG_CACHE_HOME=/workspace/.semble-cache \
    SEMBLE_INDEX_WORKERS=2

USER sandbox
WORKDIR /workspace
CMD ["sleep", "infinity"]
