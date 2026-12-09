FROM python:3.12-slim

ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple

# Non-root sandbox user for isolated office & data execution
RUN useradd -m -s /bin/bash sandbox && \
    mkdir -p /workspace/uploads /workspace/outputs /workspace/knowledge && \
    chown -R sandbox:sandbox /workspace

RUN pip install --no-cache-dir --default-timeout=120 -i "${PIP_INDEX_URL}" \
    pandas \
    openpyxl \
    python-docx \
    python-pptx \
    matplotlib \
    markitdown

USER sandbox
WORKDIR /workspace
CMD ["sleep", "infinity"]
